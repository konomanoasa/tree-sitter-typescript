#include "tree_sitter/alloc.h"
#include <stdint.h>
#include <string.h>

#include "tokens.h"
#include "tree_sitter/parser.h"

#define LENGTH(array) (sizeof(array) / sizeof((array)[0]))

static inline void advance(TSLexer *lexer) {
  lexer->advance(lexer, false);
}

static inline bool take(TSLexer *lexer, int32_t c) {
  if (lexer->lookahead != c) return false;
  advance(lexer);
  return true;
}

static inline bool line_end(int32_t c) {
  return c == '\r' || c == '\n' || c == 0x2028 || c == 0x2029;
}

static inline bool whitespace(int32_t c) {
  return line_end(c) ||
    c == ' ' ||
    c == '\t' ||
    c == '\v' ||
    c == '\f' ||
    c == 0xa0 ||
    c == 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c == 0x202f ||
    c == 0x205f ||
    c == 0x3000 ||
    c == 0xfeff;
}

static inline unsigned identifier_kind(uint32_t c) {
  if (c < LENGTH(ascii_identifier_kind)) return ascii_identifier_kind[c];
  size_t low = 0, high = LENGTH(id_ranges);
  while (low < high) {
    size_t mid = low + (high - low) / 2;
    if (c < id_ranges[mid].first) high = mid;
    else if (c > id_ranges[mid].last) low = mid + 1;
    else return id_ranges[mid].kind;
  }
  return 0;
}

static inline bool is_ascii_digit(int32_t character) {
  return character >= '0' && character <= '9';
}

static inline int hex_value(int32_t c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static inline bool
read_hex_digits(TSLexer *lexer, unsigned width, uint32_t *value) {
  *value = 0;
  for (unsigned i = 0; i < width; i++) {
    int digit = hex_value(lexer->lookahead);
    if (digit < 0) return false;
    *value = *value * 16 + (unsigned)digit;
    advance(lexer);
  }
  return true;
}

static inline bool read_code_point(TSLexer *lexer, uint32_t *value) {
  int digit = hex_value(lexer->lookahead);
  if (digit < 0) return false;
  *value = 0;
  do {
    if (*value <= 0x10ffff) *value = *value * 16 + (unsigned)digit;
    advance(lexer);
    digit = hex_value(lexer->lookahead);
  } while (digit >= 0);
  return *value <= 0x10ffff && lexer->lookahead == '}';
}

static inline bool read_unicode_escape(TSLexer *lexer, uint32_t *value) {
  if (lexer->lookahead != '{') return read_hex_digits(lexer, 4, value);
  advance(lexer);
  if (!read_code_point(lexer, value)) return false;
  advance(lexer);
  return true;
}

static inline bool string_escape_tail(TSLexer *lexer) {
  int32_t c = lexer->lookahead;
  advance(lexer);
  uint32_t value;
  if (c == 'x') return read_hex_digits(lexer, 2, &value);
  if (c == '\r') take(lexer, '\n');
  if (c == '0' && is_ascii_digit(lexer->lookahead)) {
    advance(lexer);
    return false;
  }
  return c == '0' || !is_ascii_digit(c);
}

static inline bool
read_identifier(TSLexer *lexer, char word[16], bool *escaped) {
  size_t length = 0;
  unsigned minimum = 2;
  *escaped = false;
  do {
    uint32_t c = (uint32_t)lexer->lookahead;
    if (c == '\\') {
      advance(lexer);
      if (
        !take(lexer, 'u') ||
        !read_unicode_escape(lexer, &c) ||
        identifier_kind(c) < minimum
      )
        return false;
      *escaped = true;
    } else {
      if (identifier_kind(c) < minimum) break;
      advance(lexer);
    }
    if (length < 15) word[length++] = c < 128 ? (char)c : '?';
    minimum = 1;
  } while (!lexer->eof(lexer));
  word[length] = 0;
  return minimum == 1;
}

static inline bool
listed(const char *word, const char *const *words, size_t count) {
  for (size_t i = 0; i < count; i++)
    if (strcmp(word, words[i]) == 0) return true;
  return false;
}

static inline bool reserved_word(const char *word) {
  return listed(word, reserved_words, LENGTH(reserved_words));
}

enum RegexpMode { JAVASCRIPT, REGEXP_ORDINARY, REGEXP_U, REGEXP_V };

typedef struct {
  unsigned char mode;
  uint32_t capture_count;
  bool has_named_capture;
  bool has_inner_slash;
} RegexpState;

static inline bool is_octal_digit(int32_t character) {
  return character >= '0' && character <= '7';
}

static inline bool is_ascii_letter(int32_t character) {
  return (character >= 'A' && character <= 'Z') ||
    (character >= 'a' && character <= 'z');
}

static inline bool is_class_control_letter(int32_t character) {
  return is_ascii_digit(character) || character == '_';
}

static inline bool is_lead_surrogate(uint32_t value) {
  return value >= 0xd800 && value <= 0xdbff;
}

static inline bool is_trail_surrogate(uint32_t value) {
  return value >= 0xdc00 && value <= 0xdfff;
}

static inline bool is_one_of(const char *characters, int32_t character) {
  return character > 0 &&
    character < 128 &&
    strchr(characters, character) != NULL;
}

static inline void skip_ascii_digits(TSLexer *lexer) {
  while (is_ascii_digit(lexer->lookahead)) advance(lexer);
}

static inline bool emit(TSLexer *lexer, const bool *valid, enum Token token) {
  if (!valid[token]) return false;
  lexer->result_symbol = token;
  return true;
}

static inline bool
scan_escape(TSLexer *lexer, const bool *valid, bool sloppy_string) {
  advance(lexer);
  if (lexer->eof(lexer)) return false;
  if (sloppy_string && is_ascii_digit(lexer->lookahead)) {
    int32_t first = lexer->lookahead;
    advance(lexer);
    if (is_octal_digit(first) && is_octal_digit(lexer->lookahead)) {
      advance(lexer);
      if (first <= '3' && is_octal_digit(lexer->lookahead)) advance(lexer);
    }
    return emit(lexer, valid, SIMPLE_ESCAPE);
  }
  if (lexer->lookahead == 'u') {
    advance(lexer);
    // A tagged template needs the invalid escape's range before emitting its prefix.
    lexer->mark_end(lexer);
    uint32_t value;
    if (!valid[INVALID_TEMPLATE_ESCAPE] || read_unicode_escape(lexer, &value))
      return emit(lexer, valid, STRING_UNICODE_START);
    lexer->mark_end(lexer);
  } else if (string_escape_tail(lexer)) {
    return emit(lexer, valid, SIMPLE_ESCAPE);
  }
  return emit(lexer, valid, INVALID_TEMPLATE_ESCAPE);
}

static inline bool expects_class_set_token(const bool *valid) {
  return valid[CLASS_SET_RAW_CHARACTER] ||
    valid[CLASS_NEGATION] ||
    valid[CLASS_INTERSECTION] ||
    valid[CLASS_SUBTRACTION];
}

static inline bool expects_digit_escape(const bool *valid) {
  return valid[DECIMAL_START] ||
    valid[NULL_ZERO] ||
    valid[OCTAL_ZERO] ||
    valid[OCTAL_NONZERO] ||
    valid[OCTAL_ZERO_TWO] ||
    valid[OCTAL_FOUR_TWO] ||
    valid[OCTAL_ZERO_THREE] ||
    valid[IDENTITY_SOURCE];
}

static inline bool expects_unicode_escape(const bool *valid) {
  return valid[UNICODE_FIXED_START] ||
    valid[UNICODE_PAIR_START] ||
    valid[UNICODE_LEAD_START] ||
    valid[UNICODE_TRAIL_START] ||
    valid[UNICODE_NON_SURROGATE_START] ||
    valid[UNICODE_CODE_POINT_START];
}

static inline bool expects_escaped_character(const bool *valid) {
  return valid[IDENTITY_SOURCE] ||
    valid[HEX_START] ||
    valid[CONTROL_START] ||
    valid[CLASS_CONTROL_START] ||
    valid[NAMED_REFERENCE_START];
}

static inline bool expects_pattern(const bool *valid) {
  return valid[RX_NUL] ||
    valid[RX_CLOSE] ||
    valid[RX_CLOSE_WITH_FLAGS] ||
    valid[UNICODE_PAIR_SEPARATOR] ||
    valid[LITERAL_BACKSLASH] ||
    valid[CLASS_LITERAL_BACKSLASH] ||
    valid[QUANTIFIER_OPEN] ||
    valid[LITERAL_OPEN_BRACE] ||
    expects_class_set_token(valid) ||
    expects_digit_escape(valid) ||
    expects_unicode_escape(valid) ||
    expects_escaped_character(valid);
}

// Without a pattern token, only layout and shared punctuation fit a pattern.
static inline bool expects_javascript(const bool *valid) {
  static const enum Token shared[] = {
    WHITESPACE,
    COMMENT,
    END_LINE_BREAK,
    CALL,
    ASSIGN,
    COMMA,
    BRACKET,
    LESS_THAN,
    BRACE,
    STAR,
    DIVIDE,
  };
  bool tokens[TOKEN_COUNT];
  memcpy(tokens, valid, sizeof tokens);
  for (unsigned i = 0; i < LENGTH(shared); ++i) tokens[shared[i]] = false;
  return memchr(tokens, true, sizeof tokens) != NULL;
}

static inline unsigned read_decimal_digit(TSLexer *lexer) {
  unsigned digit = (unsigned)(lexer->lookahead - '0');
  advance(lexer);
  return digit;
}

static inline bool scan_digit_escape(
  const RegexpState *regexp,
  TSLexer *lexer,
  const bool *valid
) {
  unsigned first = read_decimal_digit(lexer);
  lexer->mark_end(lexer);
  if (first == 0 && !is_ascii_digit(lexer->lookahead))
    return emit(lexer, valid, NULL_ZERO);
  if (regexp->mode != REGEXP_ORDINARY)
    return first != 0 && emit(lexer, valid, DECIMAL_START);

  uint64_t decimal = first;
  unsigned octal_length = first <= 7 ? 1 : 0;
  unsigned octal_limit = first <= 3 ? 3 : 2;
  while (
    octal_length &&
    octal_length < octal_limit &&
    is_octal_digit(lexer->lookahead)
  ) {
    decimal = decimal * 10 + read_decimal_digit(lexer);
    octal_length++;
  }
  if (first != 0 && valid[DECIMAL_START]) {
    while (decimal <= regexp->capture_count && is_ascii_digit(lexer->lookahead))
      decimal = decimal * 10 + read_decimal_digit(lexer);
    if (decimal <= regexp->capture_count)
      return emit(lexer, valid, DECIMAL_START);
  }
  if (octal_length == 0) return emit(lexer, valid, IDENTITY_SOURCE);
  enum Token token = octal_length == 3 ? OCTAL_ZERO_THREE
    : octal_length == 2 ? (first <= 3 ? OCTAL_ZERO_TWO : OCTAL_FOUR_TWO)
    : first == 0        ? OCTAL_ZERO
                        : OCTAL_NONZERO;
  return emit(lexer, valid, token);
}

static inline bool scan_interval_tail(TSLexer *lexer) {
  if (!is_ascii_digit(lexer->lookahead)) return false;
  skip_ascii_digits(lexer);
  if (lexer->lookahead == '}') return true;
  if (!take(lexer, ',')) return false;
  skip_ascii_digits(lexer);
  return lexer->lookahead == '}';
}

static inline bool scan_brace(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  lexer->mark_end(lexer);
  bool complete = scan_interval_tail(lexer);
  return emit(lexer, valid, complete ? QUANTIFIER_OPEN : LITERAL_OPEN_BRACE);
}

static inline bool scan_trail_surrogate_escape(TSLexer *lexer) {
  uint32_t value;
  return take(lexer, '\\') &&
    take(lexer, 'u') &&
    read_hex_digits(lexer, 4, &value) &&
    is_trail_surrogate(value);
}

static inline bool scan_unicode_escape(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  lexer->mark_end(lexer);
  uint32_t value;
  if (lexer->lookahead == '{' && valid[UNICODE_CODE_POINT_START])
    return read_unicode_escape(lexer, &value) &&
      emit(lexer, valid, UNICODE_CODE_POINT_START);
  if (!read_hex_digits(lexer, 4, &value))
    return emit(lexer, valid, IDENTITY_SOURCE);
  if (valid[UNICODE_FIXED_START])
    return emit(lexer, valid, UNICODE_FIXED_START);
  if (is_lead_surrogate(value))
    return emit(
      lexer,
      valid,
      scan_trail_surrogate_escape(lexer) ? UNICODE_PAIR_START
                                         : UNICODE_LEAD_START
    );
  return emit(
    lexer,
    valid,
    is_trail_surrogate(value) ? UNICODE_TRAIL_START
                              : UNICODE_NON_SURROGATE_START
  );
}

static inline bool scan_pair_separator(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  if (!take(lexer, 'u')) return false;
  lexer->mark_end(lexer);
  return emit(lexer, valid, UNICODE_PAIR_SEPARATOR);
}

static inline bool scan_literal_backslash(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  lexer->mark_end(lexer);
  if (lexer->lookahead != 'c') return false;
  advance(lexer);
  if (is_ascii_letter(lexer->lookahead)) return false;
  bool in_class = valid[CLASS_LITERAL_BACKSLASH];
  if (in_class && is_class_control_letter(lexer->lookahead)) return false;
  return emit(
    lexer,
    valid,
    in_class ? CLASS_LITERAL_BACKSLASH : LITERAL_BACKSLASH
  );
}

static inline bool scan_escaped_character(
  const RegexpState *regexp,
  TSLexer *lexer,
  const bool *valid
) {
  const int32_t c = lexer->lookahead;
  advance(lexer);
  lexer->mark_end(lexer);
  if (c == 'c') {
    if (is_ascii_letter(lexer->lookahead))
      return emit(lexer, valid, CONTROL_START);
    return is_class_control_letter(lexer->lookahead) &&
      emit(lexer, valid, CLASS_CONTROL_START);
  }
  if (c == 'x' && hex_value(lexer->lookahead) >= 0) {
    advance(lexer);
    if (hex_value(lexer->lookahead) >= 0) return emit(lexer, valid, HEX_START);
  }
  if (
    c == 'k' && (regexp->mode != REGEXP_ORDINARY || regexp->has_named_capture)
  )
    return lexer->lookahead == '<' && emit(lexer, valid, NAMED_REFERENCE_START);
  return !is_one_of("bdDsSwWfnrtv", c) && emit(lexer, valid, IDENTITY_SOURCE);
}

static inline bool scan_class_set_character(TSLexer *lexer, const bool *valid) {
  const int32_t first = lexer->lookahead;
  advance(lexer);
  lexer->mark_end(lexer);
  if (first == '^' && valid[CLASS_NEGATION])
    return emit(lexer, valid, CLASS_NEGATION);
  if (first == '-' && take(lexer, '-')) {
    lexer->mark_end(lexer);
    return emit(lexer, valid, CLASS_SUBTRACTION);
  }
  if (is_one_of("&!#$%*+,.:;<=>?@^`~", first) && lexer->lookahead == first) {
    if (first != '&') return false;
    advance(lexer);
    lexer->mark_end(lexer);
    return lexer->lookahead != '&' && emit(lexer, valid, CLASS_INTERSECTION);
  }
  return !is_one_of("()[]{}/-\\|", first) &&
    emit(lexer, valid, CLASS_SET_RAW_CHARACTER);
}

static inline bool
close_regexp(RegexpState *regexp, TSLexer *lexer, const bool *valid) {
  advance(lexer);
  enum Token close = identifier_kind((uint32_t)lexer->lookahead)
    ? RX_CLOSE_WITH_FLAGS
    : RX_CLOSE;
  if (!emit(lexer, valid, close)) return false;
  *regexp = (RegexpState){0};
  return true;
}

static inline bool
scan_regexp(RegexpState *regexp, TSLexer *lexer, const bool *valid) {
  const int32_t c = lexer->lookahead;
  if (lexer->eof(lexer) || line_end(c)) return false;
  if (c == 0 && valid[RX_NUL]) {
    advance(lexer);
    lexer->result_symbol = RX_NUL;
    return true;
  }
  if (c == '/' && (valid[RX_CLOSE] || valid[RX_CLOSE_WITH_FLAGS]))
    return close_regexp(regexp, lexer, valid);
  if (regexp->mode == REGEXP_V && c != '\\' && expects_class_set_token(valid))
    return scan_class_set_character(lexer, valid);
  if (c == '\\') {
    if (valid[UNICODE_PAIR_SEPARATOR]) return scan_pair_separator(lexer, valid);
    if (valid[LITERAL_BACKSLASH] || valid[CLASS_LITERAL_BACKSLASH])
      return scan_literal_backslash(lexer, valid);
  }
  if (c == '{' && (valid[QUANTIFIER_OPEN] || valid[LITERAL_OPEN_BRACE]))
    return scan_brace(lexer, valid);
  if (is_ascii_digit(c) && expects_digit_escape(valid))
    return scan_digit_escape(regexp, lexer, valid);
  if (c == 'u' && expects_unicode_escape(valid))
    return scan_unicode_escape(lexer, valid);
  return expects_escaped_character(valid) &&
    scan_escaped_character(regexp, lexer, valid);
}

// grammar.js lists function transitions in outer-to-inner mode order.
enum FunctionMode {
  ASYNC_FUNCTION,
  ORDINARY_FUNCTION,
  GENERATOR_FUNCTION,
  ASYNC_GENERATOR_FUNCTION,
  FUNCTION_MODE_COUNT
};

typedef struct {
  RegexpState regexp;
  bool after_line_break;
  unsigned char function_mode;
} ScannerState;

static inline bool
open_regexp(RegexpState *regexp, TSLexer *lexer, const bool *valid) {
  if (!valid[RX_OPEN_ORDINARY] && !valid[RX_OPEN_U] && !valid[RX_OPEN_V])
    return false;
  lexer->mark_end(lexer);
  RegexpState next = {.mode = REGEXP_ORDINARY};
  bool in_class = false;
  while (in_class || lexer->lookahead != '/') {
    int32_t c = lexer->lookahead;
    if (lexer->eof(lexer) || line_end(c)) return false;
    advance(lexer);
    if (c == '\\') {
      if (lexer->eof(lexer) || line_end(lexer->lookahead)) return false;
      next.has_inner_slash |= lexer->lookahead == '/';
      advance(lexer);
    } else if (in_class) {
      next.has_inner_slash |= c == '/';
      if (c == ']') in_class = false;
    } else if (c == '[') {
      in_class = true;
    } else if (c == '(') {
      bool capture = lexer->lookahead != '?';
      if (!capture) {
        advance(lexer);
        if (lexer->lookahead == '<') {
          advance(lexer);
          capture = lexer->lookahead != '=' && lexer->lookahead != '!';
          next.has_named_capture |= capture;
        }
      }
      if (capture && next.capture_count < UINT32_MAX) next.capture_count++;
    }
  }
  advance(lexer);
  unsigned flags = 0;
  while (identifier_kind((uint32_t)lexer->lookahead)) {
    int32_t c = lexer->lookahead;
    static const char letters[] = "dgimsuvy";
    if (c > 127) return false;
    const char *flag = strchr(letters, c);
    if (!flag) return false;
    unsigned bit = 1u << (flag - letters);
    if (flags & bit) return false;
    flags |= bit;
    if (c == 'u' || c == 'v') {
      if (next.mode != REGEXP_ORDINARY) return false;
      next.mode = c == 'u' ? REGEXP_U : REGEXP_V;
    }
    advance(lexer);
  }
  enum Token symbol = next.mode == REGEXP_V ? RX_OPEN_V
    : next.mode == REGEXP_U                 ? RX_OPEN_U
                                            : RX_OPEN_ORDINARY;
  if (!emit(lexer, valid, symbol)) return false;
  *regexp = next;
  return true;
}

static inline bool string_token(TSLexer *lexer, const bool *valid) {
  enum Token token = valid[SINGLE_STRING] ? SINGLE_STRING : DOUBLE_STRING;
  if (!valid[token]) return false;
  int32_t quote = token == SINGLE_STRING ? '\'' : '"';
  bool content = false;
  while (
    !lexer->eof(lexer) &&
    lexer->lookahead != quote &&
    lexer->lookahead != '\\' &&
    lexer->lookahead != '\n' &&
    lexer->lookahead != '\r'
  ) {
    advance(lexer);
    content = true;
  }
  lexer->result_symbol = token;
  return content;
}

static inline bool template_token(TSLexer *lexer) {
  bool content = false;
  while (
    !lexer->eof(lexer) && lexer->lookahead != '`' && lexer->lookahead != '\\'
  ) {
    if (lexer->lookahead == '$') {
      advance(lexer);
      if (lexer->lookahead == '{') break;
    } else {
      advance(lexer);
    }
    lexer->mark_end(lexer);
    content = true;
  }
  lexer->result_symbol = TEMPLATE_CHARS;
  return content;
}

static inline void write_u32(char *buffer, uint32_t value) {
  for (unsigned i = 0; i < 4; ++i) buffer[i] = (char)(value >> (8 * i));
}

static inline uint32_t read_u32(const char *buffer) {
  uint32_t value = 0;
  for (unsigned i = 0; i < 4; ++i)
    value |= (uint32_t)(unsigned char)buffer[i] << (8 * i);
  return value;
}

static inline unsigned serialize(void *payload, char *buffer) {
  const ScannerState *scanner = payload;
  if (!scanner) return 0;
  const RegexpState *regexp = &scanner->regexp;
  if (
    regexp->mode == JAVASCRIPT &&
    !scanner->after_line_break &&
    !scanner->function_mode
  )
    return 0;
  buffer[0] = (char)regexp->mode;
  buffer[1] = (char)(regexp->has_named_capture |
    (scanner->after_line_break << 1) |
    (regexp->has_inner_slash << 2) |
    (scanner->function_mode << 3));
  write_u32(buffer + 2, regexp->capture_count);
  return 6;
}

static inline void
deserialize(void *payload, const char *buffer, unsigned length) {
  ScannerState *scanner = payload;
  if (!scanner) return;
  *scanner = (ScannerState){0};
  RegexpState *regexp = &scanner->regexp;
  if ((length != 6) || (unsigned char)buffer[0] > REGEXP_V) return;
  regexp->mode = (unsigned char)buffer[0];
  scanner->function_mode = ((unsigned char)buffer[1] >> 3) & 3;
  regexp->has_named_capture = (buffer[1] & 1) != 0;
  regexp->has_inner_slash = (buffer[1] & 4) != 0;
  scanner->after_line_break = (buffer[1] & 2) != 0;
  regexp->capture_count = read_u32(buffer + 2);
}

static inline void skip_to_line_end(TSLexer *lexer) {
  while (!lexer->eof(lexer) && !line_end(lexer->lookahead)) advance(lexer);
}

static inline bool comment_tail(TSLexer *lexer, bool *newline) {
  if (lexer->lookahead == '/') {
    skip_to_line_end(lexer);
    return true;
  }
  advance(lexer);
  bool star = false;
  while (!lexer->eof(lexer)) {
    int32_t c = lexer->lookahead;
    advance(lexer);
    if (star && c == '/') return true;
    star = c == '*';
    *newline |= line_end(c);
  }
  return false;
}

enum { NEXT_EOF = -1, NEXT_OPERATOR = -2, NEXT_UPDATE = -3 };

// A negative result means EOF or a consumed operator.
static inline int32_t next_significant(TSLexer *lexer, bool *newline) {
  for (;;) {
    while (whitespace(lexer->lookahead)) {
      *newline |= line_end(lexer->lookahead);
      advance(lexer);
    }
    if (lexer->eof(lexer)) return NEXT_EOF;
    int32_t c = lexer->lookahead;
    if (take(lexer, '/')) {
      if (lexer->lookahead != '/' && lexer->lookahead != '*')
        return NEXT_OPERATOR;
      if (!comment_tail(lexer, newline)) return NEXT_EOF;
    } else return c;
  }
}

static inline bool skip_layout(TSLexer *lexer, bool same_line) {
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  return (!same_line || !newline) &&
    (next == NEXT_EOF || next == lexer->lookahead);
}

static inline bool can_close_instantiation(TSLexer *lexer) {
  advance(lexer);
  if (lexer->lookahead == '=') return false;
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  if (next == NEXT_EOF) return true;
  if (next == NEXT_OPERATOR) return newline || lexer->lookahead != '=';
  if (is_one_of("(`>", next)) return false;
  if (identifier_kind((uint32_t)next) == 2 || next == '\\') {
    if (newline) return true;
    char text[16] = {0};
    bool escaped = false;
    return read_identifier(lexer, text, &escaped) &&
      !escaped &&
      (!strcmp(text, "in") ||
        !strcmp(text, "instanceof") ||
        !strcmp(text, "as") ||
        !strcmp(text, "satisfies"));
  }
  advance(lexer);
  int32_t second = lexer->lookahead;
  switch (next) {
    case '<':
      return second == '<' || second == '=';
    case '+':
    case '-':
      return second == '=' || (newline && second == next);
    case '.':
      return newline && is_ascii_digit(second);
    case '!':
      return newline || second == '=';
    case '?':
      if (!take(lexer, '.') || is_ascii_digit(lexer->lookahead)) return true;
      return !skip_layout(lexer, false) ||
        !(identifier_kind((uint32_t)lexer->lookahead) ||
          lexer->lookahead == '#' ||
          lexer->lookahead == '\\');
    default:
      return newline || !(is_ascii_digit(next) || is_one_of("[~\"'#{", next));
  }
}

static inline bool expression_word(const char *word) {
  static const char *const starters[] = {
    "await",
    "yield",
    "delete",
    "void",
    "typeof",
    "new",
    "this",
    "super",
    "true",
    "false",
    "null",
    "import",
  };
  return listed(word, starters, LENGTH(starters)) || !reserved_word(word);
}

static inline bool
next_word(TSLexer *lexer, const char *expected, bool same_line) {
  if (!skip_layout(lexer, same_line)) return false;
  for (; *expected; expected++) {
    if (lexer->lookahead != *expected) return false;
    advance(lexer);
  }
  return lexer->lookahead != '\\' &&
    !identifier_kind((uint32_t)lexer->lookahead);
}

static inline bool next_name(TSLexer *lexer, char word[16], bool *escaped) {
  int32_t c = lexer->lookahead;
  return (identifier_kind((uint32_t)c) == 2 || c == '\\') &&
    read_identifier(lexer, word, escaped);
}

static inline bool declaration_head(TSLexer *lexer, const char *keyword) {
  static const char *const heads[] = {
    "declare",
    "global",
    "interface",
    "let",
    "module",
    "namespace",
    "type",
  };
  if (!listed(keyword, heads, LENGTH(heads))) return false;
  bool let = !strcmp(keyword, "let");
  if (!skip_layout(lexer, !let)) return false;
  int32_t next = lexer->lookahead;
  if (!strcmp(keyword, "global")) return next == '{';
  if (let && (next == '[' || next == '{')) return true;
  if (!strcmp(keyword, "module") && (next == '\'' || next == '"')) return true;
  char word[16] = {0};
  bool escaped = false;
  if (!next_name(lexer, word, &escaped)) return false;
  if (!reserved_word(word)) return true;
  static const char *const ambient[] = {
    "class",
    "const",
    "enum",
    "function",
    "var",
  };
  return !escaped &&
    !strcmp(keyword, "declare") &&
    listed(word, ambient, LENGTH(ambient));
}

static inline bool
using_declaration(TSLexer *lexer, const char *keyword, bool statement) {
  bool await = !strcmp(keyword, "await");
  if (await && !next_word(lexer, "using", true)) return false;
  char word[16] = {0};
  bool escaped = false;
  return skip_layout(lexer, true) &&
    next_name(lexer, word, &escaped) &&
    !reserved_word(word) &&
    (statement || await || strcmp(word, "of"));
}

static inline bool modifier_word(const char *word, bool member) {
  static const char *const modifiers[] = {
    "const",
    "in",
    "out",
    "override",
    "private",
    "protected",
    "public",
  };
  static const char *const members[] = {"abstract", "accessor", "declare"};
  return listed(word, modifiers, LENGTH(modifiers)) ||
    (member && listed(word, members, LENGTH(members)));
}

static inline bool modifier_follows(TSLexer *lexer, bool name) {
  if (!skip_layout(lexer, true) || lexer->eof(lexer)) return false;
  int32_t c = lexer->lookahead;
  if (identifier_kind((uint32_t)c) == 2 || c == '\\') return true;
  if (name) return false;
  if (c == '.') {
    advance(lexer);
    return is_ascii_digit(lexer->lookahead) || lexer->lookahead == '.';
  }
  return is_ascii_digit(c) || is_one_of("[{*#'\"", c);
}

static inline bool asserts_follows(TSLexer *lexer) {
  char word[16] = {0};
  bool escaped = false;
  return skip_layout(lexer, true) &&
    next_name(lexer, word, &escaped) &&
    (escaped || strcmp(word, "is"));
}

static inline bool mapped_type_start(TSLexer *lexer) {
  if (!skip_layout(lexer, false)) return false;
  if (lexer->lookahead == '+' || lexer->lookahead == '-') {
    advance(lexer);
    return next_word(lexer, "readonly", false);
  }
  char word[16] = {0};
  bool escaped = false;
  if (lexer->lookahead != '[') {
    if (
      !next_name(lexer, word, &escaped) ||
      escaped ||
      strcmp(word, "readonly") ||
      !skip_layout(lexer, false)
    )
      return false;
  }
  if (!take(lexer, '[') || !skip_layout(lexer, false)) return false;
  return next_name(lexer, word, &escaped) &&
    !reserved_word(word) &&
    next_word(lexer, "in", false);
}

static inline bool opens_body(const ScannerState *scanner, const bool *valid) {
  for (unsigned mode = 0; mode < FUNCTION_MODE_COUNT; mode++) {
    if (
      valid
        [OPEN_ASYNC_TO_ASYNC +
          FUNCTION_MODE_COUNT * scanner->function_mode +
          mode]
    )
      return true;
  }
  return false;
}

static inline bool continuation(
  const ScannerState *scanner,
  const bool *valid,
  const char *token,
  int32_t first,
  bool word,
  bool escaped
) {
  if (
    valid[PRIVATE_IDENTIFIER] &&
    (word ||
      is_ascii_digit(first) ||
      first == '#' ||
      first == '\'' ||
      first == '"' ||
      !strcmp(token, ".0"))
  )
    return true;
  if (word) {
    if (escaped) return false;
    if (!strcmp(token, "with")) return valid[WITH];
    if (!strcmp(token, "from")) return valid[FROM];
    if (!strcmp(token, "is")) return valid[IS];
    if (!strcmp(token, "new")) return valid[NEW];
    return (!strcmp(token, "in") || !strcmp(token, "instanceof")) &&
      valid[INSTANCEOF];
  }
  static const struct {
    const char *text;
    enum Token symbol;
  } contextual[] = {
    {"(", CALL},
    {"[", BRACKET},
    {"<", LESS_THAN},
    {"{", BRACE},
    {"`", CALL},
    {"*", STAR},
    {"/", DIVIDE},
    {"+", PLUS},
    {"-", MINUS},
    {"?.", OPTIONAL_CHAIN_OPERATOR},
    {",", COMMA},
    {"=", ASSIGN},
  };
  for (size_t i = 0; i < LENGTH(contextual); i++) {
    if (strcmp(token, contextual[i].text) == 0)
      return valid[contextual[i].symbol] ||
        (first == '{' && opens_body(scanner, valid));
  }
  return listed(token, punctuators, LENGTH(punctuators));
}

static inline bool punctuation_prefix(const char *prefix) {
  static const char *const special[] = {"++", "--", "=>", "?."};
  size_t n = strlen(prefix);
  for (size_t i = 0; i < LENGTH(special); i++) {
    if (strncmp(special[i], prefix, n) == 0) return true;
  }
  for (size_t i = 0; i < LENGTH(punctuators); i++) {
    if (strncmp(punctuators[i], prefix, n) == 0) return true;
  }
  return false;
}

static inline void
read_punctuation(TSLexer *lexer, char text[16], bool check_continuation) {
  int32_t first = lexer->lookahead;
  text[0] = first > 0 && first < 128 ? (char)first : '\1';
  advance(lexer);
  if (first == '<' && lexer->lookahead == '<') return;
  if (!check_continuation && !is_one_of("+-=?", first)) return;
  for (
    size_t i = 1; i < 4 && lexer->lookahead > 0 && lexer->lookahead < 128; i++
  ) {
    text[i] = (char)lexer->lookahead;
    if (!punctuation_prefix(text)) {
      text[i] = '\0';
      break;
    }
    advance(lexer);
  }
  if (strcmp(text, ".") == 0 && is_ascii_digit(lexer->lookahead)) text[1] = '0';
  if (strcmp(text, "?.") == 0 && is_ascii_digit(lexer->lookahead))
    text[1] = '\0';
}

static inline bool scan_digit_run(TSLexer *lexer, enum Token token, int radix) {
  int digit = hex_value(lexer->lookahead);
  if (digit < 0 || digit >= radix) return false;
  do {
    advance(lexer);
    digit = hex_value(lexer->lookahead);
  } while (digit >= 0 && digit < radix);
  lexer->mark_end(lexer);
  lexer->result_symbol = token;
  return true;
}

static inline bool numeric_marker(TSLexer *lexer, enum Token token) {
  advance(lexer);
  lexer->mark_end(lexer);
  lexer->result_symbol = token;
  return true;
}

// `new .` shares a state with `new .5`. Check one character per layout token to stay linear.
static inline bool allows_layout(TSLexer *lexer, const bool *valid) {
  int32_t c = lexer->lookahead;
  return !valid[DECIMAL_RUN] || c == 't' || c == '/' || whitespace(c);
}

static inline bool
scan_boundary(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  for (unsigned outer = 0; outer < FUNCTION_MODE_COUNT; outer++) {
    if (emit(lexer, valid, RESTORE_ASYNC + outer)) {
      scanner->function_mode = (unsigned char)outer;
      return true;
    }
  }
  if (valid[SOURCE_START]) {
    lexer->mark_end(lexer);
    lexer->result_symbol = SOURCE_START;
    if (take(lexer, '#') && lexer->lookahead == '!') {
      skip_to_line_end(lexer);
      lexer->mark_end(lexer);
      lexer->result_symbol = HASHBANG_COMMENT;
    }
    return true;
  }
  if (valid[HEX_RUN]) return scan_digit_run(lexer, HEX_RUN, 16);
  if (valid[OCTAL_RUN]) return scan_digit_run(lexer, OCTAL_RUN, 8);
  if (valid[BINARY_RUN]) return scan_digit_run(lexer, BINARY_RUN, 2);
  int32_t first = lexer->lookahead;
  if (first == '>' && valid[INSTANTIATION_END]) {
    lexer->mark_end(lexer);
    return can_close_instantiation(lexer) &&
      emit(lexer, valid, INSTANTIATION_END);
  }
  if (valid[DECIMAL_RUN] && is_ascii_digit(first))
    return scan_digit_run(lexer, DECIMAL_RUN, 10);
  if (valid[NUMERIC_SEPARATOR] && first == '_')
    return numeric_marker(lexer, NUMERIC_SEPARATOR);
  if (valid[EXPONENT_LOWER] && first == 'e')
    return numeric_marker(lexer, EXPONENT_LOWER);
  if (valid[EXPONENT_UPPER] && first == 'E')
    return numeric_marker(lexer, EXPONENT_UPPER);
  if (valid[WORD_BOUNDARY] || valid[DECIMAL_INTEGER_END]) {
    lexer->result_symbol =
      valid[DECIMAL_INTEGER_END] ? DECIMAL_INTEGER_END : WORD_BOUNDARY;
    lexer->mark_end(lexer);
    return !(valid[DECIMAL_INTEGER_END] && first == '.') &&
      first != '\\' &&
      identifier_kind((uint32_t)first) != 2 &&
      !is_ascii_digit(first);
  }
  bool eof = lexer->eof(lexer);
  if (whitespace(first)) {
    do {
      scanner->after_line_break |= line_end(lexer->lookahead);
      advance(lexer);
    } while (whitespace(lexer->lookahead));
    lexer->mark_end(lexer);
    return allows_layout(lexer, valid) && emit(lexer, valid, WHITESPACE);
  }
  lexer->mark_end(lexer);
  char text[16] = {0};
  bool escaped = false;
  bool word = identifier_kind((uint32_t)first) == 2 || first == '\\';
  if (first == '/') {
    advance(lexer);
    if (lexer->lookahead == '/' || lexer->lookahead == '*') {
      if (!valid[COMMENT] || !comment_tail(lexer, &scanner->after_line_break))
        return false;
      lexer->mark_end(lexer);
      return allows_layout(lexer, valid) && emit(lexer, valid, COMMENT);
    }
    text[0] = '/';
  } else if (word) {
    if (!read_identifier(lexer, text, &escaped)) return false;
  } else if (!eof) {
    if (first == '#' && valid[PRIVATE_IDENTIFIER]) {
      advance(lexer);
      if (!read_identifier(lexer, text, &escaped)) return false;
      lexer->mark_end(lexer);
      return emit(lexer, valid, PRIVATE_IDENTIFIER);
    }
    read_punctuation(
      lexer,
      text,
      scanner->after_line_break && (valid[ASI] || valid[LINE_BREAK_ASI])
    );
  }

  bool newline = scanner->after_line_break;
  bool postfix = strcmp(text, "++") == 0 || strcmp(text, "--") == 0;
  bool arrow = strcmp(text, "=>") == 0;
  bool names =
    !eof && (word || is_ascii_digit(first) || is_one_of("['\"", first));
  if (names && emit(lexer, valid, ACCESSOR_END)) return true;
  bool breaks =
    newline && !continuation(scanner, valid, text, first, word, escaped);
  if (valid[END_CONCISE] && (eof || is_one_of(",;:)]}", first) || breaks)) {
    return emit(lexer, valid, END_CONCISE);
  }
  if (first != ';' && emit(lexer, valid, DO_SEMICOLON)) return true;
  if (valid[ASI] && first != ';' && (first == '}' || eof || breaks)) {
    lexer->result_symbol = ASI;
    return true;
  }
  if (
    first != ';' &&
    first != '}' &&
    (eof || breaks) &&
    emit(lexer, valid, LINE_BREAK_ASI)
  )
    return true;
  bool angle = first == '<' && text[1] == 0 && lexer->lookahead != '=';
  bool doubled = angle && lexer->lookahead == '<';
  enum Token open_angle = doubled ? DOUBLE_ANGLE_START : LESS_THAN;
  enum Token attached_angle =
    doubled ? SAME_LINE_DOUBLE_ANGLE : SAME_LINE_LESS_THAN;
  enum Token same_line = TOKEN_COUNT;
  if (first == '[' && valid[SAME_LINE_BRACKET]) same_line = SAME_LINE_BRACKET;
  else if (angle && valid[attached_angle]) same_line = attached_angle;
  else if (
    first == '!' && text[1] == 0 && lexer->lookahead != '=' && valid[NON_NULL]
  )
    same_line = NON_NULL;
  else if (!escaped && !strcmp(text, "extends") && valid[CONDITIONAL_EXTENDS])
    same_line = CONDITIONAL_EXTENDS;
  else if (!escaped && !strcmp(text, "as") && valid[AS_OPERATOR])
    same_line = AS_OPERATOR;
  else if (!escaped && !strcmp(text, "satisfies") && valid[SATISFIES_OPERATOR])
    same_line = SATISFIES_OPERATOR;
  else if (!escaped && !strcmp(text, "is") && valid[SAME_LINE_IS])
    same_line = SAME_LINE_IS;
  bool restricted_operand = valid[RESTRICTED_OPERAND] &&
    !eof &&
    ((word && strcmp(text, "in") && strcmp(text, "instanceof")) ||
      is_ascii_digit(first) ||
      is_one_of("([{#!~*/+-'\"`.<", first));
  if (newline) {
    if (same_line == attached_angle && valid[open_angle]) {
      lexer->mark_end(lexer);
      return emit(lexer, valid, open_angle);
    }
    if (
      same_line != TOKEN_COUNT ||
      restricted_operand ||
      arrow ||
      (postfix && (valid[POSTFIX_INCREMENT] || valid[POSTFIX_DECREMENT]))
    )
      return false;
    if (emit(lexer, valid, END_LINE_BREAK)) return true;
  } else if (restricted_operand) {
    return emit(lexer, valid, RESTRICTED_OPERAND);
  }

  if (word && !escaped) {
    bool readonly = !strcmp(text, "readonly");
    enum Token marker = readonly ? READONLY_START : MODIFIER_START;
    // When a type may start, only parameter states can take a modifier.
    bool modifies = readonly
      ? !valid[MAPPED_TYPE_START] || valid[MODIFIER_START]
      : modifier_word(text, !valid[MAPPED_TYPE_START]);
    if (valid[marker] && modifies)
      return modifier_follows(lexer, valid[MAPPED_TYPE_START]) &&
        emit(lexer, valid, marker);
    if (valid[ASSERTS_START] && !strcmp(text, "asserts"))
      return asserts_follows(lexer) && emit(lexer, valid, ASSERTS_START);
    if (valid[INTRINSIC] && !strcmp(text, "intrinsic")) {
      lexer->mark_end(lexer);
      return !(skip_layout(lexer, false) && lexer->lookahead == '.') &&
        emit(lexer, valid, INTRINSIC);
    }
  }
  if (first == '{') {
    if (valid[MAPPED_TYPE_START])
      return mapped_type_start(lexer) && emit(lexer, valid, MAPPED_TYPE_START);
    for (unsigned mode = 0; mode < FUNCTION_MODE_COUNT; mode++) {
      enum Token token = OPEN_ASYNC_TO_ASYNC +
        FUNCTION_MODE_COUNT * scanner->function_mode +
        mode;
      if (emit(lexer, valid, token)) {
        lexer->mark_end(lexer);
        scanner->function_mode = (unsigned char)mode;
        return true;
      }
    }
  } else if (!eof) {
    for (unsigned mode = 0; mode < 2; mode++) {
      if (
        emit(
          lexer,
          valid,
          BEGIN_ASYNC_TO_ASYNC + 2 * scanner->function_mode + mode
        )
      ) {
        scanner->function_mode = (unsigned char)mode;
        return true;
      }
    }
  }
  bool async = word && !escaped && strcmp(text, "async") == 0;
  if (valid[FOR_OF_START] || valid[FOR_ASYNC_OF_START])
    return emit(
      lexer,
      valid,
      async && next_word(lexer, "of", false) ? FOR_ASYNC_OF_START : FOR_OF_START
    );
  if (valid[DEFAULT_EXPRESSION_START] || valid[DEFAULT_DECLARATION_START]) {
    bool declaration = word &&
      (!strcmp(text, "function") ||
        !strcmp(text, "class") ||
        !strcmp(text, "interface") ||
        (!strcmp(text, "abstract") && next_word(lexer, "class", true)) ||
        (async && next_word(lexer, "function", true)));
    return emit(
      lexer,
      valid,
      declaration ? DEFAULT_DECLARATION_START : DEFAULT_EXPRESSION_START
    );
  }
  if (async && valid[ASYNC_DECLARATION_START])
    return emit(
      lexer,
      valid,
      next_word(lexer, "function", true) ? ASYNC_DECLARATION_START
                                         : EXPRESSION_START
    );
  if (
    word &&
    !escaped &&
    valid[USING_DECLARATION_START] &&
    (!strcmp(text, "using") || !strcmp(text, "await"))
  )
    return emit(
      lexer,
      valid,
      using_declaration(lexer, text, valid[EXPRESSION_START])
        ? USING_DECLARATION_START
        : EXPRESSION_START
    );
  if (valid[EXPRESSION_START]) {
    bool starts = word
      ? expression_word(text)
      : is_ascii_digit(first) || is_one_of("([#!~+-'\"/`.<", first);
    if (starts && word) {
      if (!strcmp(text, "import")) {
        starts = skip_layout(lexer, false) &&
          (lexer->lookahead == '(' || lexer->lookahead == '.');
      } else if (!strcmp(text, "abstract")) {
        starts = !next_word(lexer, "class", true);
      } else if (!escaped) {
        starts = !declaration_head(lexer, text);
      }
    }
    if (starts) return emit(lexer, valid, EXPRESSION_START);
  }
  if (async && valid[ASYNC_MODIFIER]) {
    lexer->mark_end(lexer);
    return skip_layout(lexer, true) && emit(lexer, valid, ASYNC_MODIFIER);
  }
  if (first == '/') return open_regexp(&scanner->regexp, lexer, valid);
  lexer->mark_end(lexer);
  bool await = !strcmp(text, "await");
  bool yield = !strcmp(text, "yield");
  bool ordinary = (await &&
                    (scanner->function_mode == ORDINARY_FUNCTION ||
                      scanner->function_mode == GENERATOR_FUNCTION)) ||
    (yield && scanner->function_mode < GENERATOR_FUNCTION);
  if (!escaped && ordinary && valid[CONTEXTUAL_IDENTIFIER]) {
    if (
      !skip_layout(lexer, true) || !identifier_kind((uint32_t)lexer->lookahead)
    )
      return emit(lexer, valid, CONTEXTUAL_IDENTIFIER);
  }
  if (escaped) {
    bool keyword = ((await || yield) && !ordinary) ||
      (valid[INTRINSIC] &&
        !strcmp(text, "intrinsic") &&
        !(skip_layout(lexer, false) && lexer->lookahead == '.'));
    if (keyword || reserved_word(text))
      return emit(lexer, valid, ESCAPED_RESERVED_IDENTIFIER);
    return emit(lexer, valid, ESCAPED_IDENTIFIER);
  }
  if (!strcmp(text, "?.")) return emit(lexer, valid, OPTIONAL_CHAIN_OPERATOR);
  if (same_line == AS_OPERATOR || same_line == SATISFIES_OPERATOR) {
    if (
      skip_layout(lexer, false) && take(lexer, '=') && lexer->lookahead == '>'
    )
      return false;
  }
  if (same_line != TOKEN_COUNT) return emit(lexer, valid, same_line);
  if (angle) return emit(lexer, valid, open_angle);
  if (arrow) return emit(lexer, valid, ARROW);
  bool plus = first == '+';
  if (postfix)
    return emit(lexer, valid, plus ? POSTFIX_INCREMENT : POSTFIX_DECREMENT);
  if ((plus || first == '-') && text[1] == 0)
    return emit(lexer, valid, plus ? PLUS : MINUS);
  return false;
}

static inline bool
scan_javascript(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  if (valid[ERROR_SENTINEL]) {
    // With all tokens enabled the parse state cannot distinguish a class or escape.
    return scanner->regexp.mode != JAVASCRIPT &&
      !scanner->regexp.has_inner_slash &&
      lexer->lookahead == '/' &&
      close_regexp(&scanner->regexp, lexer, valid);
  }
  if (scanner->regexp.mode != JAVASCRIPT) {
    if (expects_pattern(valid))
      return scan_regexp(&scanner->regexp, lexer, valid);
    if (!expects_javascript(valid)) return false;
    scanner->regexp = (RegexpState){0};
  }
  if (valid[SIMPLE_ESCAPE] && lexer->lookahead == '\\')
    return scan_escape(lexer, valid, false);
  if (valid[TEMPLATE_CHARS]) return template_token(lexer);
  if (valid[SIMPLE_ESCAPE]) return string_token(lexer, valid);
  uint32_t value;
  if (valid[HEX4_DIGITS])
    return read_hex_digits(lexer, 4, &value) && emit(lexer, valid, HEX4_DIGITS);
  if (valid[CODE_POINT])
    return read_code_point(lexer, &value) && emit(lexer, valid, CODE_POINT);
  bool matched = scan_boundary(scanner, lexer, valid);
  if (lexer->lookahead >= 0x80) advance(lexer);
  return matched;
}

static inline bool scan(void *payload, TSLexer *lexer, const bool *valid) {
  ScannerState *scanner = payload;
  if (!scanner) return false;
  ScannerState next = *scanner;
  if (!scan_javascript(&next, lexer, valid)) return false;
  if (
    lexer->result_symbol != WHITESPACE &&
    lexer->result_symbol != COMMENT &&
    lexer->result_symbol != END_CONCISE &&
    !(lexer->result_symbol >= RESTORE_ASYNC &&
      lexer->result_symbol < RESTORE_ASYNC + 4)
  )
    next.after_line_break = false;
  *scanner = next;
  return true;
}

void *tree_sitter_typescript_external_scanner_create(void) {
  return ts_calloc(1, sizeof(ScannerState));
}
void tree_sitter_typescript_external_scanner_destroy(void *payload) {
  ts_free(payload);
}
unsigned
tree_sitter_typescript_external_scanner_serialize(void *payload, char *buffer) {
  return serialize(payload, buffer);
}
void tree_sitter_typescript_external_scanner_deserialize(
  void *payload,
  const char *buffer,
  unsigned length
) {
  deserialize(payload, buffer, length);
}
bool tree_sitter_typescript_external_scanner_scan(
  void *payload,
  TSLexer *lexer,
  const bool *valid
) {
  return scan(payload, lexer, valid);
}
