#include "tree_sitter/array.h"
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

static inline bool source_character(TSLexer *lexer) {
  return lexer->lookahead >= 0 && !lexer->eof(lexer);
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
    c == 0x85 ||
    c == 0xa0 ||
    c == 0x1680 ||
    (c >= 0x2000 && c <= 0x200b) ||
    c == 0x202f ||
    c == 0x205f ||
    c == 0x3000 ||
    c == 0xfeff;
}

static inline unsigned
lookup_identifier(uint32_t c, const IdentifierRange *ranges, size_t high) {
  if (c < LENGTH(ascii_identifier_kind)) return ascii_identifier_kind[c];
  size_t low = 0;
  while (low < high) {
    size_t mid = low + (high - low) / 2;
    if (c < ranges[mid].first) high = mid;
    else if (c > ranges[mid].last) low = mid + 1;
    else return ranges[mid].kind;
  }
  return 0;
}

static inline unsigned identifier_kind(uint32_t c) {
  return lookup_identifier(c, id_ranges, LENGTH(id_ranges));
}

static inline bool regexp_flag_character(uint32_t c) {
  return lookup_identifier(c, regexp_flag_ranges, LENGTH(regexp_flag_ranges)) !=
    0;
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
  if (c == '\r') take(lexer, '\n');
  if (c == '0' && is_ascii_digit(lexer->lookahead)) {
    advance(lexer);
    return false;
  }
  return c == '0' || !is_ascii_digit(c);
}

static inline bool is_lead_surrogate(uint32_t value) {
  return value >= 0xd800 && value <= 0xdbff;
}

static inline bool is_trail_surrogate(uint32_t value) {
  return value >= 0xdc00 && value <= 0xdfff;
}

static inline uint32_t take_scalar(TSLexer *lexer) {
  uint32_t c = (uint32_t)lexer->lookahead;
  advance(lexer);
  if (is_lead_surrogate(c) && is_trail_surrogate((uint32_t)lexer->lookahead)) {
    c = 0x10000 + ((c - 0xd800) << 10) + (uint32_t)lexer->lookahead - 0xdc00;
    advance(lexer);
  }
  return c;
}

static inline bool identifier_candidate(int32_t c) {
  return c == '\\' ||
    is_lead_surrogate((uint32_t)c) ||
    identifier_kind((uint32_t)c) == 2;
}

static inline bool read_identifier(
  TSLexer *lexer,
  char word[16],
  bool *external,
  bool *has_escape
) {
  size_t length = 0;
  unsigned minimum = 2;
  *external = false;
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
      *external = true;
      if (has_escape) *has_escape = true;
    } else if (is_lead_surrogate(c) || c > 0xffff) {
      if (!is_lead_surrogate(c) && identifier_kind(c) < minimum) break;
      c = take_scalar(lexer);
      if (identifier_kind(c) < minimum) return false;
      *external = true;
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

static bool reserved_type_reference(const char *word) {
  static const char *const type_keywords[] =
    {"false", "import", "new", "null", "this", "true", "typeof", "void"};
  return reserved_word(word) &&
    !listed(word, type_keywords, LENGTH(type_keywords));
}

static bool constraint_type_reference(const char *word) {
  static const char *const expression_keywords[] =
    {"class", "delete", "in", "instanceof", "super"};
  return !listed(word, expression_keywords, LENGTH(expression_keywords));
}

static bool reserved_type_parameter_modifier(const char *word) {
  return !strcmp(word, "const") || !strcmp(word, "in");
}

enum RegexpMode { JAVASCRIPT, REGEXP_ORDINARY, REGEXP_U, REGEXP_V };

typedef struct {
  unsigned char mode;
  uint32_t capture_count;
  bool has_named_capture;
  bool has_inner_slash;
} RegexpState;

static inline bool is_ascii_letter(int32_t character) {
  return (character >= 'A' && character <= 'Z') ||
    (character >= 'a' && character <= 'z');
}

static inline bool is_class_control_letter(int32_t character) {
  return is_ascii_digit(character) || character == '_';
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

static inline bool scan_escape(TSLexer *lexer, const bool *valid) {
  advance(lexer);
  if (!source_character(lexer)) return false;
  if (lexer->lookahead == 'u') {
    advance(lexer);
    lexer->mark_end(lexer);
    uint32_t value;
    if (!valid[INVALID_TEMPLATE_ESCAPE] || read_unicode_escape(lexer, &value))
      return emit(lexer, valid, STRING_UNICODE_START);
    lexer->mark_end(lexer);
  } else if (take(lexer, 'x')) {
    lexer->mark_end(lexer);
    uint32_t value;
    if (read_hex_digits(lexer, 2, &value))
      return emit(lexer, valid, STRING_HEX_START);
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

static inline bool expects_pattern(const bool *valid) {
  return valid[RX_NUL] ||
    valid[RX_SUPPLEMENTARY] ||
    valid[RX_CLOSE] ||
    valid[RX_CLOSE_WITH_FLAGS] ||
    valid[UNICODE_PAIR_SEPARATOR] ||
    valid[LITERAL_BACKSLASH] ||
    valid[CLASS_LITERAL_BACKSLASH] ||
    valid[QUANTIFIER_OPEN] ||
    valid[LITERAL_OPEN_BRACE] ||
    expects_class_set_token(valid) ||
    valid[UNICODE_NON_SURROGATE_START] ||
    valid[UNICODE_FIXED_START] ||
    valid[HEX_START] ||
    valid[IDENTITY_SOURCE];
}

static inline bool expects_javascript(const bool *valid) {
  static const enum Token shared[] = {
    WHITESPACE,
    LINE_COMMENT_START,
    BLOCK_COMMENT_START,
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
  lexer->mark_end(lexer);
  unsigned first = read_decimal_digit(lexer);
  if (first == 0 && !is_ascii_digit(lexer->lookahead)) {
    lexer->mark_end(lexer);
    return emit(lexer, valid, NULL_ZERO);
  }
  if (regexp->mode != REGEXP_ORDINARY)
    return first != 0 && emit(lexer, valid, DECIMAL_START);
  if (first != 0 && valid[DECIMAL_START]) {
    uint64_t decimal = first;
    while (decimal <= regexp->capture_count && is_ascii_digit(lexer->lookahead))
      decimal = decimal * 10 + read_decimal_digit(lexer);
    if (decimal <= regexp->capture_count)
      return emit(lexer, valid, DECIMAL_START);
  }
  return first <= 7 && emit(lexer, valid, OCTAL_START);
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

static inline bool scan_regexp_escape(
  const RegexpState *regexp,
  TSLexer *lexer,
  const bool *valid
) {
  advance(lexer);
  const int32_t c = lexer->lookahead;
  if (!source_character(lexer) || line_end(c)) return false;
  if (c == 'u') return scan_unicode_escape(lexer, valid);
  if (is_ascii_digit(c)) return scan_digit_escape(regexp, lexer, valid);
  if (c == 'c') {
    lexer->mark_end(lexer);
    advance(lexer);
    if (is_ascii_letter(lexer->lookahead)) {
      lexer->mark_end(lexer);
      return emit(lexer, valid, CONTROL_START);
    }
    if (
      valid[CLASS_CONTROL_START] && is_class_control_letter(lexer->lookahead)
    ) {
      lexer->mark_end(lexer);
      return emit(lexer, valid, CLASS_CONTROL_START);
    }
    return emit(
      lexer,
      valid,
      valid[CLASS_LITERAL_BACKSLASH] ? CLASS_LITERAL_BACKSLASH
                                     : LITERAL_BACKSLASH
    );
  }
  if (
    is_one_of("bdDsSwWfnrtv", c) ||
    (c == 'B' && !valid[CLASS_LITERAL_BACKSLASH])
  )
    return false;
  take_scalar(lexer);
  lexer->mark_end(lexer);
  if (c == 'x' && hex_value(lexer->lookahead) >= 0) {
    advance(lexer);
    if (hex_value(lexer->lookahead) >= 0) return emit(lexer, valid, HEX_START);
  }
  if (
    c == 'k' && (regexp->mode != REGEXP_ORDINARY || regexp->has_named_capture)
  )
    return lexer->lookahead == '<' && emit(lexer, valid, NAMED_REFERENCE_START);
  return emit(lexer, valid, IDENTITY_SOURCE);
}

static inline bool scan_class_set_character(TSLexer *lexer, const bool *valid) {
  const int32_t first = (int32_t)take_scalar(lexer);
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
  enum Token close = regexp_flag_character((uint32_t)lexer->lookahead)
    ? RX_CLOSE_WITH_FLAGS
    : RX_CLOSE;
  if (!emit(lexer, valid, close)) return false;
  *regexp = (RegexpState){0};
  return true;
}

static inline bool
scan_regexp(RegexpState *regexp, TSLexer *lexer, const bool *valid) {
  const int32_t c = lexer->lookahead;
  if (!source_character(lexer) || line_end(c)) return false;
  if (valid[RX_SUPPLEMENTARY] && (c > 0xffff || is_lead_surrogate((uint32_t)c)))
    return take_scalar(lexer) > 0xffff && emit(lexer, valid, RX_SUPPLEMENTARY);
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
    return scan_regexp_escape(regexp, lexer, valid);
  }
  return c == '{' &&
    (valid[QUANTIFIER_OPEN] || valid[LITERAL_OPEN_BRACE]) &&
    scan_brace(lexer, valid);
}

// Match the order of outerModes in grammar.js.
enum FunctionMode {
  ASYNC_FUNCTION,
  ORDINARY_FUNCTION,
  GENERATOR_FUNCTION,
  ASYNC_GENERATOR_FUNCTION,
  MODULE_CONTEXT,
  TRACK_ASYNC,
  TRACK_ORDINARY,
  TRACK_GENERATOR,
  TRACK_ASYNC_GENERATOR,
  FUNCTION_MODE_COUNT = MODULE_CONTEXT
};

typedef struct {
  TSStateId start, parameter_start;
  TSSymbol list, parameters, parameter_tail, parameter_property;
  TSSymbol array_pattern, object_pattern;
} TypeLookahead;

typedef struct {
  TypeLookahead types;
  uint32_t unclosed_angles;
  RegexpState regexp;
  uint32_t pending_slashes;
  bool after_line_break;
  bool line_start_is;
  unsigned char function_mode;
} ScannerState;

static inline bool
scan_slash(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  bool recovering = valid[ERROR_SENTINEL];
  if (recovering && (!valid[DIVIDE] || is_one_of("/*=", lexer->lookahead)))
    return false;
  if (scanner->pending_slashes && valid[DIVIDE] && lexer->lookahead != '=') {
    scanner->pending_slashes--;
    lexer->mark_end(lexer);
    return emit(lexer, valid, DIVIDE);
  }
  if (
    !recovering &&
    !valid[RX_OPEN_ORDINARY] &&
    !valid[RX_OPEN_U] &&
    !valid[RX_OPEN_V]
  )
    return false;
  lexer->mark_end(lexer);
  uint32_t inner_slashes = 0, overlapping_slashes = 0;
  RegexpState next = {.mode = REGEXP_ORDINARY};
  bool in_class = false;
  while (in_class || lexer->lookahead != '/') {
    int32_t c = lexer->lookahead;
    if (lexer->eof(lexer) || line_end(c)) break;
    advance(lexer);
    if (c == '\\') {
      if (lexer->eof(lexer) || line_end(lexer->lookahead)) break;
      next.has_inner_slash |= lexer->lookahead == '/';
      advance(lexer);
    } else if (in_class) {
      if (c == '/') {
        next.has_inner_slash = true;
        if (recovering && is_one_of("/*=", lexer->lookahead)) return false;
        inner_slashes++;
      } else if (c == '[') overlapping_slashes = inner_slashes;
      else if (c == ']') in_class = false;
    } else if (c == '[') {
      if (scanner->pending_slashes || (recovering && next.has_inner_slash))
        return false;
      in_class = true;
      inner_slashes = 0;
      overlapping_slashes = 0;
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
  if (lexer->lookahead != '/') {
    if (!overlapping_slashes) return false;
    if (recovering) {
      scanner->pending_slashes = overlapping_slashes;
      return emit(lexer, valid, DIVIDE);
    }
    if (!in_class) return false;
    while (whitespace(lexer->lookahead)) advance(lexer);
    if (!lexer->eof(lexer) && !is_one_of("]/", lexer->lookahead)) return false;
    if (!emit(lexer, valid, RX_OPEN_ORDINARY)) return false;
    scanner->regexp = next;
    return true;
  }
  if (recovering) return false;
  advance(lexer);
  unsigned flags = 0;
  while (regexp_flag_character((uint32_t)lexer->lookahead)) {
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
  scanner->regexp = next;
  return true;
}

static inline bool string_token(TSLexer *lexer, const bool *valid) {
  enum Token token = valid[SINGLE_STRING] ? SINGLE_STRING : DOUBLE_STRING;
  if (!valid[token]) return false;
  int32_t quote = token == SINGLE_STRING ? '\'' : '"';
  bool content = false;
  while (
    source_character(lexer) &&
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
    source_character(lexer) &&
    lexer->lookahead != '`' &&
    lexer->lookahead != '\\'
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
    !scanner->pending_slashes &&
    !scanner->unclosed_angles &&
    !scanner->after_line_break &&
    !scanner->line_start_is &&
    scanner->function_mode == MODULE_CONTEXT
  )
    return 0;
  buffer[0] = (char)regexp->mode;
  buffer[1] = (char)(regexp->has_named_capture |
    (scanner->after_line_break << 1) |
    (regexp->has_inner_slash << 2) |
    (scanner->line_start_is << 3) |
    (scanner->function_mode << 4));
  write_u32(
    buffer + 2,
    regexp->mode == JAVASCRIPT ? scanner->unclosed_angles
                               : regexp->capture_count
  );
  if (!scanner->pending_slashes) return 6;
  write_u32(buffer + 6, scanner->pending_slashes);
  return 10;
}

static inline void
deserialize(void *payload, const char *buffer, unsigned length) {
  ScannerState *scanner = payload;
  if (!scanner) return;
  *scanner =
    (ScannerState){.types = scanner->types, .function_mode = MODULE_CONTEXT};
  RegexpState *regexp = &scanner->regexp;
  if (
    (length != 6 && length != 10) ||
    (unsigned char)buffer[0] > REGEXP_V ||
    ((unsigned char)buffer[1] >> 4) > TRACK_ASYNC_GENERATOR
  )
    return;
  regexp->mode = (unsigned char)buffer[0];
  scanner->function_mode = (unsigned char)buffer[1] >> 4;
  regexp->has_named_capture = (buffer[1] & 1) != 0;
  regexp->has_inner_slash = (buffer[1] & 4) != 0;
  scanner->after_line_break = (buffer[1] & 2) != 0;
  scanner->line_start_is = (buffer[1] & 8) != 0;
  if (regexp->mode == JAVASCRIPT)
    scanner->unclosed_angles = read_u32(buffer + 2);
  else regexp->capture_count = read_u32(buffer + 2);
  if (length == 10) scanner->pending_slashes = read_u32(buffer + 6);
}

static inline void skip_to_line_end(TSLexer *lexer) {
  while (source_character(lexer) && !line_end(lexer->lookahead)) advance(lexer);
}

static inline bool
comment_tail(TSLexer *lexer, bool *newline, bool mark_start) {
  bool line = lexer->lookahead == '/';
  advance(lexer);
  if (mark_start) lexer->mark_end(lexer);
  if (line) {
    skip_to_line_end(lexer);
    return true;
  }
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
      if (!comment_tail(lexer, newline, false)) return NEXT_EOF;
    } else return c;
  }
}

static inline bool skip_layout(TSLexer *lexer, bool same_line) {
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  return (!same_line || !newline) &&
    (next == NEXT_EOF || next == lexer->lookahead);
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
can_close_instantiation(TSLexer *lexer, bool include_call_and_tag) {
  advance(lexer);
  if (lexer->lookahead == '=') return false;
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  if (next == NEXT_EOF) return true;
  if (next == NEXT_OPERATOR) return newline || lexer->lookahead != '=';
  if (is_one_of("(`", next)) return include_call_and_tag;
  if (next == '>') return false;
  if (identifier_candidate(next)) {
    if (newline) return true;
    char text[16] = {0};
    bool escaped = false;
    return read_identifier(lexer, text, &escaped, NULL) &&
      !escaped &&
      (!strcmp(text, "as") ||
        !strcmp(text, "satisfies") ||
        (!expression_word(text) &&
          strcmp(text, "class") &&
          strcmp(text, "function")));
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
      return second == '.' || (newline && is_ascii_digit(second));
    case '!':
      return newline || second == '=';
    case '?':
      if (!take(lexer, '.') || is_ascii_digit(lexer->lookahead)) return true;
      return !skip_layout(lexer, false) ||
        !(identifier_kind((uint32_t)lexer->lookahead) ||
          lexer->lookahead == '#' ||
          lexer->lookahead == '\\');
    default:
      return newline || !(is_ascii_digit(next) || is_one_of("[~\"'#{@", next));
  }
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
  return (identifier_candidate(c)) &&
    read_identifier(lexer, word, escaped, NULL);
}

static bool dotted_name(TSLexer *lexer) {
  char name[16];
  bool escaped, newline = false;
  take(lexer, '#');
  if (!next_name(lexer, name, &escaped)) return false;
  int32_t next = next_significant(lexer, &newline);
  return newline || (next != '#' && !identifier_candidate(next));
}

static inline bool contextual_operand(TSLexer *lexer) {
  if (!skip_layout(lexer, true)) return false;
  int32_t c = lexer->lookahead;
  if (c == 'e') return !next_word(lexer, "extends", true);
  return identifier_kind((uint32_t)c) ||
    is_one_of("#'\"", c) ||
    (take(lexer, '.') && is_ascii_digit(lexer->lookahead));
}

static inline bool
active_keyword(const ScannerState *scanner, const char *name) {
  unsigned mode = scanner->function_mode;
  if (mode >= TRACK_ASYNC) mode -= TRACK_ASYNC;
  if (!strcmp(name, "await"))
    return mode == MODULE_CONTEXT ||
      mode == ASYNC_FUNCTION ||
      mode == ASYNC_GENERATOR_FUNCTION;
  return !strcmp(name, "yield") &&
    (mode == GENERATOR_FUNCTION || mode == ASYNC_GENERATOR_FUNCTION);
}

static inline bool
contextual_name_allowed(const ScannerState *scanner, const char *name) {
  return scanner->function_mode == MODULE_CONTEXT ||
    !active_keyword(scanner, name);
}

static bool index_signature_ahead(const ScannerState *scanner, TSLexer *lexer) {
  if (!skip_layout(lexer, false)) return false;
  if (lexer->lookahead == ']') return true;
  if (take(lexer, '.')) return take(lexer, '.') && take(lexer, '.');
  char name[16];
  bool escaped;
  if (
    !next_name(lexer, name, &escaped) ||
    !contextual_name_allowed(scanner, name) ||
    !skip_layout(lexer, false)
  )
    return false;
  if (take(lexer, '?'))
    return skip_layout(lexer, false) && is_one_of(":,]", lexer->lookahead);
  return is_one_of(":,", lexer->lookahead);
}

static inline bool declaration_head(TSLexer *lexer, const char *keyword) {
  static const char *const heads[] = {
    "global",
    "interface",
    "let",
    "module",
    "namespace",
    "type",
  };
  if (!listed(keyword, heads, LENGTH(heads))) return false;
  if (!strcmp(keyword, "global"))
    return skip_layout(lexer, false) && lexer->lookahead == '{';
  bool let = !strcmp(keyword, "let");
  if (!skip_layout(lexer, !let)) return false;
  int32_t next = lexer->lookahead;
  if (let && (next == '[' || next == '{')) return true;
  if (!strcmp(keyword, "module") && (next == '\'' || next == '"')) return true;
  char word[16] = {0};
  bool escaped = false;
  return next_name(lexer, word, &escaped) && !reserved_word(word);
}

static inline bool
using_declaration(TSLexer *lexer, const char *keyword, bool statement) {
  bool await = !strcmp(keyword, "await");
  if (await && !next_word(lexer, "using", false)) return false;
  char word[16] = {0};
  bool escaped = false;
  if (!skip_layout(lexer, true)) return false;
  if (lexer->lookahead == '{') return true;
  if (!next_name(lexer, word, &escaped) || reserved_word(word)) return false;
  if (statement || await || strcmp(word, "of")) return true;
  if (!skip_layout(lexer, false)) return false;
  if (take(lexer, '=')) return !is_one_of("=>", lexer->lookahead);
  return is_one_of(":;", lexer->lookahead);
}

static bool import_modifier(TSLexer *lexer, bool type) {
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  if (next == ',' || next == '=') return false;
  if (next != 'f' || !next_word(lexer, "from", false)) return true;
  next = next_significant(lexer, &newline);
  if (!type) return next != '\'' && next != '"';
  return next == '=' || (next == 'f' && next_word(lexer, "from", false));
}

static bool import_angle(TSLexer *lexer) {
  return take(lexer, '<') && !is_one_of("<=", lexer->lookahead);
}

static bool import_expression(TSLexer *lexer) {
  return skip_layout(lexer, false) &&
    (is_one_of("(.", lexer->lookahead) || import_angle(lexer));
}

static inline bool declaration_modifier(const char *word) {
  return !strcmp(word, "static") ||
    listed(word, declaration_modifiers, LENGTH(declaration_modifiers));
}

static inline bool word_operator(const char *word) {
  static const char *const operators[] =
    {"as", "in", "instanceof", "satisfies"};
  return listed(word, operators, LENGTH(operators));
}

static bool
skip_declaration_modifiers(TSLexer *lexer, char word[16], bool *has_static) {
  bool escaped;
  while (declaration_modifier(word) || !strcmp(word, "declare")) {
    bool is_static = !strcmp(word, "static");
    if (is_static && *has_static) return false;
    *has_static |= is_static;
    if (!skip_layout(lexer, !is_static) || !next_name(lexer, word, &escaped))
      return false;
  }
  return true;
}

static bool modified_declaration(TSLexer *lexer, const char *word) {
  static const char *const declarations[] = {
    "class",
    "const",
    "enum",
    "export",
    "function",
    "let",
    "var",
  };
  if (listed(word, declarations, LENGTH(declarations))) return true;
  if (!strcmp(word, "import")) return !import_expression(lexer);
  if (!strcmp(word, "using") || !strcmp(word, "await"))
    return using_declaration(lexer, word, true);
  return declaration_head(lexer, word);
}

static enum Token declare_start(TSLexer *lexer) {
  if (!skip_layout(lexer, true)) return EXPRESSION_START;
  char word[16];
  bool escaped;
  if (!next_name(lexer, word, &escaped))
    return is_ascii_digit(lexer->lookahead) ||
        is_one_of("@{'\"", lexer->lookahead)
      ? STANDALONE_DECLARE_START
      : EXPRESSION_START;
  if (word_operator(word)) return EXPRESSION_START;
  bool has_static = false;
  if (
    skip_declaration_modifiers(lexer, word, &has_static) &&
    (!strcmp(word, "type") || modified_declaration(lexer, word))
  )
    return TOKEN_COUNT;
  return STANDALONE_DECLARE_START;
}

static bool same_line_arrow(TSLexer *lexer) {
  return skip_layout(lexer, true) &&
    take(lexer, '=') &&
    lexer->lookahead == '>';
}

static enum Token
declaration_start(TSLexer *lexer, const char *modifier, bool escaped_modifier) {
  bool newline = false;
  bool is_static = !strcmp(modifier, "static");
  bool async = !strcmp(modifier, "async");
  char word[16];
  bool escaped;
  if (
    next_significant(lexer, &newline) < 0 ||
    (newline && !is_static) ||
    !next_name(lexer, word, &escaped)
  )
    return EXPRESSION_START;
  if (!newline && !async && strcmp(modifier, "abstract") && word_operator(word))
    return SINGLE_EXPRESSION_START;
  if (escaped_modifier) return EXPRESSION_START;
  if (async && !strcmp(word, "function")) return ASYNC_DECLARATION_START;
  if (!is_static && declaration_modifier(word))
    return async && same_line_arrow(lexer) ? EXPRESSION_START
                                           : DECLARATION_MODIFIER_START;
  bool repeated = false;
  if (is_static && !skip_declaration_modifiers(lexer, word, &repeated))
    return EXPRESSION_START;
  bool declaration = !strcmp(word, "declare")
    ? declare_start(lexer) == TOKEN_COUNT
    : modified_declaration(lexer, word);
  if (!declaration) return EXPRESSION_START;
  return repeated ? TOKEN_COUNT : DECLARATION_MODIFIER_START;
}

static inline bool member_modifier(const char *word) {
  return listed(word, type_member_modifiers, LENGTH(type_member_modifiers));
}

static bool starts_arrow_parameters(
  const ScannerState *scanner,
  TSLexer *lexer,
  const char *word
) {
  if (!contextual_name_allowed(scanner, word)) return false;
  if (!member_modifier(word))
    return !reserved_word(word) || !strcmp(word, "this");
  if (!skip_layout(lexer, false)) return false;
  if (is_one_of("):,?=", lexer->lookahead)) return true;
  char name[16];
  bool escaped;
  return strcmp(word, "async") &&
    next_name(lexer, name, &escaped) &&
    !reserved_word(name) &&
    strcmp(name, "as") &&
    contextual_name_allowed(scanner, name);
}

static inline bool same_line_parameter_modifier(const char *word) {
  return strcmp(word, "static") && strcmp(word, "export");
}

static bool parameter_modifier_follows(TSLexer *lexer, const char *word) {
  if (!skip_layout(lexer, same_line_parameter_modifier(word))) return false;
  if (take(lexer, '.')) return lexer->lookahead == '.';
  if (lexer->lookahead == '[') return true;
  if (strcmp(word, "export"))
    return lexer->lookahead == '{' || identifier_candidate(lexer->lookahead);
  char name[16];
  bool escaped;
  return next_name(lexer, name, &escaped) &&
    strcmp(name, "as") &&
    strcmp(name, "type");
}

static inline bool modifier_follows(TSLexer *lexer, bool same_line) {
  if (!skip_layout(lexer, same_line) || lexer->eof(lexer)) return false;
  int32_t c = lexer->lookahead;
  if (identifier_candidate(c)) return true;
  if (c == '.') {
    advance(lexer);
    return is_ascii_digit(lexer->lookahead) || lexer->lookahead == '.';
  }
  return is_ascii_digit(c) || is_one_of("[{*#'\"", c);
}

static inline bool member_name_start(int32_t c) {
  return identifier_candidate(c) || is_ascii_digit(c) || is_one_of("['\"", c);
}

static inline bool member_name_ahead(TSLexer *lexer, int32_t next) {
  return member_name_start(next) ||
    next == '#' ||
    (next == '.' && take(lexer, '.') && is_ascii_digit(lexer->lookahead));
}

static bool accessor_follows(TSLexer *lexer) {
  char word[16];
  bool escaped;
  return next_name(lexer, word, &escaped) &&
    (!strcmp(word, "get") || !strcmp(word, "set")) &&
    skip_layout(lexer, true) &&
    member_name_ahead(lexer, lexer->lookahead);
}

static bool scan_type_member_modifier(
  TSLexer *lexer,
  const bool *valid,
  const char *text,
  bool escaped
) {
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  bool modifies =
    (!newline || !strcmp(text, "static") || !strcmp(text, "export")) &&
    strcmp(text, "const") &&
    strcmp(text, "default") &&
    member_name_ahead(lexer, next);
  bool delimited = is_one_of(",;", next);
  if (delimited) {
    advance(lexer);
    next = next_significant(lexer, &newline);
  }
  if (next >= 0 && accessor_follows(lexer) && !(escaped && delimited))
    return !escaped && emit(lexer, valid, DELIMITED_MODIFIER_START);
  if (modifies)
    return !escaped && emit(lexer, valid, TYPE_MEMBER_MODIFIER_START);
  return escaped &&
    emit(
      lexer,
      valid,
      reserved_word(text) ? ESCAPED_RESERVED_IDENTIFIER_START
                          : ESCAPED_IDENTIFIER_START
    );
}

static inline bool intrinsic_keyword(TSLexer *lexer) {
  return !(skip_layout(lexer, false) && lexer->lookahead == '.');
}

static bool predicate_follows(TSLexer *lexer, const char *parameter) {
  char word[16];
  bool escaped;
  return !reserved_word(parameter) &&
    skip_layout(lexer, true) &&
    next_name(lexer, word, &escaped) &&
    !strcmp(word, "is");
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

static inline unsigned
entered_mode(const ScannerState *scanner, const bool *valid, enum Token base) {
  for (unsigned mode = 0; mode < FUNCTION_MODE_COUNT; mode++)
    if (valid[base + FUNCTION_MODE_COUNT * scanner->function_mode + mode])
      return mode;
  return FUNCTION_MODE_COUNT;
}

static inline bool enter_function(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  enum Token base
) {
  unsigned mode = entered_mode(scanner, valid, base);
  if (mode == FUNCTION_MODE_COUNT) return false;
  lexer->result_symbol =
    base + FUNCTION_MODE_COUNT * scanner->function_mode + mode;
  if (base == BEGIN_ASYNC_TO_ASYNC && scanner->function_mode >= TRACK_ASYNC)
    mode += TRACK_ASYNC;
  scanner->function_mode = (unsigned char)mode;
  return true;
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
    if (!strcmp(token, "from")) return valid[FROM];
    if (escaped) return false;
    if (!strcmp(token, "with")) return valid[WITH];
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
    {"=>", ARROW},
  };
  for (size_t i = 0; i < LENGTH(contextual); i++) {
    if (strcmp(token, contextual[i].text) == 0)
      return valid[contextual[i].symbol] ||
        (first == '{' &&
          entered_mode(scanner, valid, OPEN_ASYNC_TO_ASYNC) <
            FUNCTION_MODE_COUNT);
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

static inline bool allows_layout(TSLexer *lexer, const bool *valid) {
  int32_t c = lexer->lookahead;
  return !valid[DECIMAL_RUN] ||
    identifier_candidate(c) ||
    c == '#' ||
    c == '/' ||
    whitespace(c);
}

enum LookaheadGoal { TYPE_ARGUMENTS, PARAMETER_PATTERN };

static bool matches_lookahead(
  const ScannerState *scanner,
  TSLexer *lexer,
  enum LookaheadGoal goal,
  uint32_t *unclosed
);

static bool closes_function_head(TSLexer *lexer) {
  return skip_layout(lexer, false) &&
    take(lexer, ')') &&
    skip_layout(lexer, false) &&
    take(lexer, '=') &&
    lexer->lookahead == '>';
}

static inline bool quoted_constructor(TSLexer *lexer, int32_t quote) {
  const char *name = "constructor";
  while (!lexer->eof(lexer) && lexer->lookahead != quote) {
    uint32_t c = (uint32_t)lexer->lookahead;
    advance(lexer);
    if (c == '\\') {
      if (lexer->eof(lexer)) return false;
      int32_t escape = lexer->lookahead;
      advance(lexer);
      if (line_end(escape)) {
        if (escape == '\r') take(lexer, '\n');
        continue;
      }
      if (escape == 'u') {
        if (!read_unicode_escape(lexer, &c)) return false;
      } else if (escape == 'x') {
        if (!read_hex_digits(lexer, 2, &c)) return false;
      } else {
        if (is_one_of("bfnrtv", escape)) return false;
        c = (uint32_t)escape;
      }
    }
    if (!*name || c != (uint32_t)*name) return false;
    name++;
  }
  return !*name &&
    take(lexer, quote) &&
    skip_layout(lexer, false) &&
    lexer->lookahead == '(';
}

static inline bool parenthesized_type_starter(TSLexer *lexer) {
  do {
    if (!skip_layout(lexer, false)) return false;
  } while (take(lexer, '('));
  char word[16];
  bool escaped;
  if (!next_name(lexer, word, &escaped) || !reserved_type_reference(word))
    return true;
  static const char *const starters[] =
    {"const", "default", "export", "function", "in"};
  return listed(word, starters, LENGTH(starters));
}

static bool starts_function_type(const ScannerState *scanner, TSLexer *lexer) {
  if (!skip_layout(lexer, false)) return false;
  while (!is_one_of("[{", lexer->lookahead)) {
    char word[16];
    bool escaped, newline = false;
    if (!next_name(lexer, word, &escaped)) return false;
    if (next_significant(lexer, &newline) == ')')
      return (!reserved_word(word) || !strcmp(word, "this")) &&
        closes_function_head(lexer);
    if (
      !member_modifier(word) || (newline && same_line_parameter_modifier(word))
    )
      return false;
  }
  return matches_lookahead(scanner, lexer, PARAMETER_PATTERN, NULL);
}

static uint32_t unclosed_angles(TSLexer *lexer) {
  uint32_t count = 0;
  for (;;) {
    char name[16];
    bool escaped;
    if (!skip_layout(lexer, false)) return 0;
    if (take(lexer, '<') || !identifier_candidate(lexer->lookahead)) break;
    if (
      !read_identifier(lexer, name, &escaped, NULL) ||
      !skip_layout(lexer, false)
    )
      return 0;
    if (take(lexer, '.')) continue;
    if (!take(lexer, '<')) break;
    count++;
  }
  uint32_t brackets = 0;
  while (count) {
    if (!skip_layout(lexer, false)) return 0;
    int32_t c = lexer->lookahead;
    if (lexer->eof(lexer) || is_one_of(";}", c)) return count;
    if (c == '>') count--;
    else if (c == '[') brackets++;
    else if (c == ']') {
      if (!brackets) return count;
      brackets--;
    } else if (!identifier_kind((uint32_t)c) && !is_one_of("(),.=+!-&|", c))
      return 0;
    advance(lexer);
  }
  return 0;
}

static bool scan_angle(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  enum Token fallback
) {
  lexer->mark_end(lexer);
  if (scanner->unclosed_angles && fallback == LESS_THAN) {
    scanner->unclosed_angles--;
    return emit(lexer, valid, LESS_THAN);
  }
  enum Token committed =
    lexer->lookahead == '<' ? COMMITTED_DOUBLE_ANGLE : COMMITTED_TYPE_ANGLE;
  bool comparison = fallback == LESS_THAN && valid[LESS_THAN];
  if (scanner->types.start && (valid[committed] || comparison)) {
    bool matches = matches_lookahead(
      scanner,
      lexer,
      TYPE_ARGUMENTS,
      comparison ? &scanner->unclosed_angles : NULL
    );
    if (matches && emit(lexer, valid, committed)) return true;
  }
  return emit(lexer, valid, fallback);
}

static bool tuple_label(TSLexer *lexer, int32_t first, const char *word) {
  if (first == '.') {
    if (!take(lexer, '.') || !take(lexer, '.') || !skip_layout(lexer, false))
      return false;
    take(lexer, '#');
    char name[16];
    bool escaped;
    if (!next_name(lexer, name, &escaped)) return false;
  } else if (
    !word || (reserved_type_reference(word) && strcmp(word, "function"))
  )
    return false;
  return skip_layout(lexer, false) &&
    (!take(lexer, '?') || skip_layout(lexer, false)) &&
    lexer->lookahead == ':';
}

static bool type_question_end(TSLexer *lexer) {
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  return next == NEXT_EOF ||
    is_one_of(",;:)]}>=", next) ||
    (!newline && next == 'e' && next_word(lexer, "extends", true));
}

static bool const_type_name(TSLexer *lexer) {
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  if (next == '.') return true;
  if (is_one_of("|&", next)) {
    advance(lexer);
    return lexer->lookahead != next;
  }
  if (newline) return false;
  if (take(lexer, '?')) return type_question_end(lexer);
  if (take(lexer, '!')) return lexer->lookahead != '=';
  return is_one_of("[<", next) || identifier_candidate(next);
}

static bool heritage_object(TSLexer *lexer) {
  if (!skip_layout(lexer, false) || !take(lexer, '}')) return true;
  if (!skip_layout(lexer, false)) return false;
  if (is_one_of("{,", lexer->lookahead)) return true;
  char word[16];
  bool escaped;
  return next_name(lexer, word, &escaped) &&
    !escaped &&
    (!strcmp(word, "implements") || !strcmp(word, "extends"));
}

static inline bool
scan_boundary(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  lexer->mark_end(lexer);
  if (valid[AWAIT_REFERENCE_END])
    return scanner->function_mode < TRACK_ASYNC &&
      emit(lexer, valid, AWAIT_REFERENCE_END);
  if (valid[BEGIN_MODULE_CLASS] && scanner->function_mode == MODULE_CONTEXT) {
    scanner->function_mode = TRACK_ORDINARY;
    return emit(lexer, valid, BEGIN_MODULE_CLASS);
  }
  for (unsigned outer = 0; outer <= TRACK_ASYNC_GENERATOR; outer++) {
    if (emit(lexer, valid, RESTORE_ASYNC + outer)) {
      scanner->function_mode = (unsigned char)outer;
      return true;
    }
  }
  if (emit(lexer, valid, PAREN_BOUNDARY)) return true;
  if (valid[SOURCE_START]) {
    lexer->result_symbol = SOURCE_START;
    if (take(lexer, '#') && take(lexer, '!')) {
      lexer->mark_end(lexer);
      lexer->result_symbol = HASHBANG_START;
    }
    return true;
  }
  if (valid[HEX_RUN]) return scan_digit_run(lexer, HEX_RUN, 16);
  if (valid[OCTAL_RUN]) return scan_digit_run(lexer, OCTAL_RUN, 8);
  if (valid[BINARY_RUN]) return scan_digit_run(lexer, BINARY_RUN, 2);
  int32_t first = lexer->lookahead;
  if (first == '>' && valid[INSTANTIATION_END]) {
    return can_close_instantiation(lexer, false) &&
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
  if (valid[BIGINT_SUFFIX] && first == 'n')
    return numeric_marker(lexer, BIGINT_SUFFIX);
  if (emit(lexer, valid, RADIX_INTEGER_END)) return true;
  if (valid[WORD_BOUNDARY] || valid[DECIMAL_INTEGER_END]) {
    lexer->result_symbol =
      valid[DECIMAL_INTEGER_END] ? DECIMAL_INTEGER_END : WORD_BOUNDARY;
    if (
      (valid[DECIMAL_INTEGER_END] && first == '.') ||
      first == '\\' ||
      is_ascii_digit(first)
    )
      return false;
    uint32_t next =
      is_lead_surrogate((uint32_t)first) ? take_scalar(lexer) : (uint32_t)first;
    return identifier_kind(next) != 2;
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
  char text[16] = {0};
  bool escaped = false;
  bool has_escape = false;
  bool word = identifier_candidate(first);
  if (
    scanner->function_mode == MODULE_CONTEXT &&
    emit(lexer, valid, MODULE_PARAMETERS_START)
  )
    return true;
  if (first == '@' && emit(lexer, valid, PARAMETER_DECORATORS_START))
    return true;
  if (valid[PARAMETER_DECORATORS_END]) {
    if (word || is_one_of("[{", first))
      return emit(lexer, valid, PARAMETER_DECORATORS_END);
    if (take(lexer, '.'))
      return take(lexer, '.') &&
        lexer->lookahead == '.' &&
        emit(lexer, valid, PARAMETER_DECORATORS_END);
  }
  if (valid[DOTTED_NAME_START] && (word || first == '#'))
    return (!scanner->after_line_break || dotted_name(lexer)) &&
      emit(lexer, valid, DOTTED_NAME_START);
  if (first == '/') {
    advance(lexer);
    if (lexer->lookahead == '/' || lexer->lookahead == '*') {
      enum Token start =
        lexer->lookahead == '/' ? LINE_COMMENT_START : BLOCK_COMMENT_START;
      if (
        !valid[start] || !comment_tail(lexer, &scanner->after_line_break, true)
      )
        return false;
      return allows_layout(lexer, valid) && emit(lexer, valid, start);
    }
    text[0] = '/';
  } else if (word) {
    if (!read_identifier(lexer, text, &escaped, &has_escape)) return false;
  } else if (!eof) {
    if (first == '#' && valid[PRIVATE_IDENTIFIER]) {
      advance(lexer);
      if (!read_identifier(lexer, text, &escaped, &has_escape)) return false;
      if (!has_escape) lexer->mark_end(lexer);
      return emit(
        lexer,
        valid,
        has_escape ? ESCAPED_PRIVATE_START : PRIVATE_IDENTIFIER
      );
    }
    read_punctuation(
      lexer,
      text,
      scanner->after_line_break && (valid[ASI] || valid[LINE_BREAK_ASI])
    );
  }

  bool newline = scanner->after_line_break;
  if (newline && emit(lexer, valid, THROW_LINE_BREAK)) return true;
  if (
    valid[DECLARATION_END] &&
    (eof ||
      is_one_of(";}", first) ||
      (newline && !is_one_of("[{", first) && (!word || reserved_word(text))))
  )
    return emit(lexer, valid, DECLARATION_END);
  if (valid[IMPORT_MODIFIER_START] && word) {
    bool type = !strcmp(text, "type");
    if (
      type || (!escaped && (!strcmp(text, "defer") || !strcmp(text, "source")))
    ) {
      if (import_modifier(lexer, type))
        return emit(lexer, valid, IMPORT_MODIFIER_START);
      return escaped && emit(lexer, valid, ESCAPED_TYPE_START);
    }
  }
  if (valid[MODULE_EXPRESSION_START] && !eof && !is_one_of("'\"", first))
    return emit(lexer, valid, MODULE_EXPRESSION_START);
  if (
    valid[PHASE_EXPRESSION_START] &&
    !eof &&
    (word ? reserved_word(text) : !is_one_of("*{'\"", first))
  )
    return emit(lexer, valid, PHASE_EXPRESSION_START);
  if (valid[ALIAS_NAME_START])
    return word && !newline && emit(lexer, valid, ALIAS_NAME_START);
  if (
    valid[DECORATED_IMPORT_EXPRESSION_START] &&
    !word &&
    !eof &&
    !is_one_of("'\"{*", first)
  )
    return emit(lexer, valid, DECORATED_IMPORT_EXPRESSION_START);
  if (valid[IMPORT_EXPRESSION_START] && word && !escaped && reserved_word(text))
    return emit(lexer, valid, IMPORT_EXPRESSION_START);
  bool postfix = strcmp(text, "++") == 0 || strcmp(text, "--") == 0;
  bool arrow = strcmp(text, "=>") == 0;
  bool names = member_name_start(first) ||
    (first == '.' && is_ascii_digit(lexer->lookahead));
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
  enum Token same_line = TOKEN_COUNT;
  if (
    first == '[' && valid[SAME_LINE_BRACKET] && !valid[DECLARED_INDEX_BRACKET]
  )
    same_line = SAME_LINE_BRACKET;
  else if (arrow && valid[SAME_LINE_ARROW]) same_line = SAME_LINE_ARROW;
  else if (angle && valid[ATTACHED_ANGLE]) same_line = ATTACHED_ANGLE;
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
  else if (!escaped && !strcmp(text, "with") && valid[EXPORT_WITH])
    same_line = EXPORT_WITH;
  bool restricted_operand = valid[RESTRICTED_OPERAND] &&
    !eof &&
    ((word && strcmp(text, "in") && strcmp(text, "instanceof")) ||
      is_ascii_digit(first) ||
      is_one_of("([{#!~*/+-'\"`.<", first));
  if (
    first == '?' &&
    !text[1] &&
    (valid[TYPE_QUESTION_START] || valid[CONDITIONAL_START])
  ) {
    if (!newline && valid[TYPE_QUESTION_START] && type_question_end(lexer))
      return emit(lexer, valid, TYPE_QUESTION_START);
    return emit(lexer, valid, CONDITIONAL_START);
  }
  if (newline) {
    if (same_line == ATTACHED_ANGLE && valid[open_angle]) {
      return scan_angle(scanner, lexer, valid, open_angle);
    }
    if (same_line == SAME_LINE_IS && emit(lexer, valid, END_LINE_BREAK)) {
      scanner->line_start_is = true;
      return true;
    }
    if (
      same_line != TOKEN_COUNT ||
      restricted_operand ||
      (postfix && (valid[POSTFIX_INCREMENT] || valid[POSTFIX_DECREMENT]))
    )
      return false;
    if (emit(lexer, valid, END_LINE_BREAK)) return true;
  } else if (same_line == SAME_LINE_IS && scanner->line_start_is) {
    return false;
  } else if (restricted_operand) {
    return emit(lexer, valid, RESTRICTED_OPERAND);
  }
  if (valid[ITERATION_SEPARATOR] && !escaped) {
    if (!strcmp(text, "in")) return emit(lexer, valid, ITERATION_SEPARATOR);
    if (!strcmp(text, "of")) {
      if (same_line_arrow(lexer)) return false;
      return emit(lexer, valid, ITERATION_SEPARATOR);
    }
  }

  if (
    first == '[' &&
    (valid[DECLARED_INDEX_BRACKET] || valid[COMPUTED_NAME_OPEN_ASYNC])
  ) {
    lexer->mark_end(lexer);
    if (valid[DECLARED_INDEX_BRACKET] && index_signature_ahead(scanner, lexer))
      return emit(lexer, valid, DECLARED_INDEX_BRACKET);
    if (scanner->function_mode < TRACK_ASYNC) return false;
    scanner->function_mode -= TRACK_ASYNC;
    return emit(
      lexer,
      valid,
      COMPUTED_NAME_OPEN_ASYNC + scanner->function_mode
    );
  }
  if (valid[ARROW_PARAMETERS_START])
    return !eof &&
      first != '@' &&
      starts_arrow_parameters(scanner, lexer, text) &&
      emit(lexer, valid, ARROW_PARAMETERS_START);
  if (
    valid[CONTEXTUAL_NAME_START] &&
    !eof &&
    contextual_name_allowed(scanner, text)
  )
    return emit(lexer, valid, CONTEXTUAL_NAME_START);
  if (valid[IMPLEMENTS_CLASS_NAME] && !strcmp(text, "implements")) {
    lexer->mark_end(lexer);
    return skip_layout(lexer, false) &&
      is_one_of("<{", lexer->lookahead) &&
      emit(lexer, valid, IMPLEMENTS_CLASS_NAME);
  }
  if (valid[HERITAGE_EXPRESSION_START] && word && !strcmp(text, "implements")) {
    if (!skip_layout(lexer, false)) return false;
    if (take(lexer, '?'))
      return lexer->lookahead == '.' &&
        emit(lexer, valid, HERITAGE_EXPRESSION_START);
    return is_one_of(".,", lexer->lookahead) &&
      (emit(lexer, valid, HERITAGE_NAME_START) ||
        emit(lexer, valid, HERITAGE_EXPRESSION_START));
  }
  if (
    valid[HERITAGE_NAME_START] &&
    word &&
    !active_keyword(scanner, text) &&
    !reserved_word(text)
  )
    return emit(lexer, valid, HERITAGE_NAME_START);
  if (
    valid[HERITAGE_EXPRESSION_START] &&
    !eof &&
    !is_one_of("#,;}", first) &&
    strcmp(text, "extends") &&
    (first != '{' || heritage_object(lexer))
  )
    return emit(lexer, valid, HERITAGE_EXPRESSION_START);
  if (
    valid[CONSTRAINT_AWAIT_START] &&
    !escaped &&
    !strcmp(text, "await") &&
    active_keyword(scanner, text)
  )
    return emit(lexer, valid, CONSTRAINT_AWAIT_START);
  if (valid[TUPLE_LABEL_START] && tuple_label(lexer, first, word ? text : NULL))
    return emit(lexer, valid, TUPLE_LABEL_START);
  if (
    (valid[TYPE_LIST_START] ||
      (valid[TYPE_ARGUMENT_START] &&
        !scanner->unclosed_angles &&
        !active_keyword(scanner, text))) &&
    !eof &&
    !is_one_of(">]),};#", first)
  )
    return (first != '(' || parenthesized_type_starter(lexer)) &&
      (emit(lexer, valid, TYPE_LIST_START) ||
        emit(lexer, valid, TYPE_ARGUMENT_START));
  if (valid[RETURN_TYPE_START])
    return emit(
      lexer,
      valid,
      word && predicate_follows(lexer, text) ? PREDICATE_START
                                             : RETURN_TYPE_START
    );
  if (valid[CONSTRUCT_SIGNATURE_START] && !strcmp(text, "new")) {
    if (skip_layout(lexer, false) && is_one_of("(<", lexer->lookahead))
      return emit(lexer, valid, CONSTRUCT_SIGNATURE_START);
    return escaped && emit(lexer, valid, ESCAPED_RESERVED_IDENTIFIER_START);
  }
  bool async = word && !escaped && strcmp(text, "async") == 0;
  if (valid[CONSTRUCTOR_START]) {
    if (!strcmp(text, "constructor"))
      return emit(lexer, valid, CONSTRUCTOR_START);
    if (first == '"' || first == '\'')
      return quoted_constructor(lexer, first) &&
        emit(lexer, valid, CONSTRUCTOR_START);
  }
  if (word && !strcmp(text, "new") && valid[OPERATOR_NEW_NAME]) {
    lexer->mark_end(lexer);
    return emit(lexer, valid, RESERVED_TYPE_IDENTIFIER) ||
      emit(lexer, valid, OPERATOR_NEW_NAME);
  }
  if (
    word &&
    valid[TYPE_QUERY_IDENTIFIER] &&
    strcmp(text, "import") &&
    (escaped || strcmp(text, "this")) &&
    (reserved_word(text) || !strcmp(text, "await") || !strcmp(text, "yield"))
  ) {
    lexer->mark_end(lexer);
    return emit(lexer, valid, TYPE_QUERY_IDENTIFIER);
  }
  if (
    word &&
    ((
       escaped && !strcmp(text, "function") && valid[RESERVED_TYPE_IDENTIFIER]
     ) ||
      valid[REQUIRED_TYPE_NAME] ||
      (valid[CONSTRAINT_TYPE_NAME] && constraint_type_reference(text))) &&
    reserved_type_reference(text)
  ) {
    if (valid[ESCAPED_CONST_START] && !strcmp(text, "const")) {
      bool type_name = const_type_name(lexer);
      if (!escaped)
        return type_name && emit(lexer, valid, TYPE_PARAMETER_MODIFIER_START);
      if (!type_name) return emit(lexer, valid, ESCAPED_CONST_START);
    }
    if (has_escape && valid[ESCAPED_IDENTIFIER_START])
      return emit(lexer, valid, ESCAPED_IDENTIFIER_START);
    lexer->mark_end(lexer);
    return emit(lexer, valid, RESERVED_TYPE_IDENTIFIER) ||
      emit(lexer, valid, REQUIRED_TYPE_NAME) ||
      emit(lexer, valid, CONSTRAINT_TYPE_NAME);
  }
  if (
    word &&
    (valid[DELIMITED_MODIFIER_START] || valid[TYPE_MEMBER_MODIFIER_START]) &&
    (member_modifier(text) ||
      !strcmp(text, "default") ||
      !strcmp(text, "const"))
  )
    return scan_type_member_modifier(lexer, valid, text, escaped);
  if (word && !escaped) {
    bool is_static = !strcmp(text, "static");
    bool is_export = !strcmp(text, "export");
    bool is_const = !strcmp(text, "const");
    bool modifier = member_modifier(text);
    if (valid[PARAMETER_MODIFIER_START] && modifier)
      return parameter_modifier_follows(lexer, text) &&
        emit(lexer, valid, PARAMETER_MODIFIER_START);
    bool readonly = !strcmp(text, "readonly");
    enum Token marker = readonly ? READONLY_START : MODIFIER_START;
    bool type_parameters = valid[BINDING_MODIFIER_START];
    bool modifies = readonly
      ? !valid[MAPPED_TYPE_START] || valid[MODIFIER_START] || type_parameters
      : is_const || (modifier && !async && !is_static);
    if (valid[marker] && modifies)
      return modifier_follows(lexer, !is_export) && emit(lexer, valid, marker);
    if (
      type_parameters && (is_const || (modifier && !is_export && !readonly))
    ) {
      bool reserved = reserved_type_parameter_modifier(text);
      enum Token start = reserved && !valid[REQUIRED_TYPE_NAME]
        ? BINDING_MODIFIER_START
        : TYPE_PARAMETER_MODIFIER_START;
      return skip_layout(lexer, !is_static) &&
        identifier_candidate(lexer->lookahead) &&
        emit(lexer, valid, start);
    }
    if (valid[ASSERTS_START] && !strcmp(text, "asserts"))
      return skip_layout(lexer, true) &&
        identifier_candidate(lexer->lookahead) &&
        emit(lexer, valid, ASSERTS_START);
    if (valid[INTRINSIC] && !strcmp(text, "intrinsic")) {
      lexer->mark_end(lexer);
      return intrinsic_keyword(lexer) && emit(lexer, valid, INTRINSIC);
    }
  }
  if (first == '{') {
    if (
      scanner->function_mode == MODULE_CONTEXT &&
      emit(lexer, valid, MODULE_CLASS_START)
    )
      return true;
    if (valid[MAPPED_TYPE_START])
      return mapped_type_start(lexer) && emit(lexer, valid, MAPPED_TYPE_START);
    if (enter_function(scanner, lexer, valid, OPEN_ASYNC_TO_ASYNC)) {
      lexer->mark_end(lexer);
      return true;
    }
  }
  if (!eof && enter_function(scanner, lexer, valid, BEGIN_ASYNC_TO_ASYNC))
    return true;
  if (valid[DEFAULT_EXPRESSION_START] || valid[DEFAULT_DECLARATION_START]) {
    if (first == '@') return emit(lexer, valid, DEFAULT_DECORATORS_START);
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
  if (word && !strcmp(text, "declare") && valid[AMBIENT_MODIFIER_START]) {
    if (valid[STANDALONE_DECLARE_START]) {
      enum Token start = declare_start(lexer);
      if (start != TOKEN_COUNT) return emit(lexer, valid, start);
    } else if (!skip_layout(lexer, true) || lexer->lookahead == '@')
      return false;
    return !escaped && emit(lexer, valid, AMBIENT_MODIFIER_START);
  }
  if (
    word &&
    valid[DECORATED_MODIFIER_START] &&
    !escaped &&
    member_modifier(text) &&
    strcmp(text, "static") &&
    strcmp(text, "export") &&
    strcmp(text, "declare")
  ) {
    if (!skip_layout(lexer, true)) return false;
    if (async && next_word(lexer, "function", true))
      return emit(lexer, valid, ASYNC_DECLARATION_START);
    return emit(lexer, valid, DECORATED_MODIFIER_START);
  }
  if (
    word &&
    valid[DECLARATION_MODIFIER_START] &&
    (!escaped || valid[EXPRESSION_START]) &&
    (!async || valid[ASYNC_DECLARATION_START]) &&
    declaration_modifier(text)
  ) {
    enum Token start = declaration_start(lexer, text, escaped);
    return start != TOKEN_COUNT && emit(lexer, valid, start);
  }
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
  if (escaped && valid[ESCAPED_GLOBAL_START] && !strcmp(text, "global"))
    return declaration_head(lexer, text)
      ? emit(lexer, valid, ESCAPED_GLOBAL_START)
      : emit(lexer, valid, EXPRESSION_START);
  if (valid[EXPRESSION_START]) {
    bool starts = word
      ? expression_word(text)
      : is_ascii_digit(first) || is_one_of("([#!~+-'\"/`.<", first);
    if (starts && word) {
      if (!strcmp(text, "import")) {
        starts = import_expression(lexer);
      } else if (!strcmp(text, "abstract")) {
        starts = !next_word(lexer, "class", true);
      } else if (!escaped) {
        starts = !declaration_head(lexer, text);
      }
    }
    if (starts) return emit(lexer, valid, EXPRESSION_START);
  }
  if (valid[IMPORT_BEFORE_ANGLE] && !escaped && !strcmp(text, "import")) {
    lexer->mark_end(lexer);
    return skip_layout(lexer, false) &&
      import_angle(lexer) &&
      emit(lexer, valid, IMPORT_BEFORE_ANGLE);
  }
  if (async && emit(lexer, valid, ASYNC_DECLARATION_START)) return true;
  if (async && valid[ASYNC_MODIFIER]) {
    lexer->mark_end(lexer);
    return skip_layout(lexer, true) && emit(lexer, valid, ASYNC_MODIFIER);
  }
  if (first == '/') return scan_slash(scanner, lexer, valid);
  if (
    first == '(' && valid[FUNCTION_TYPE_START] && scanner->types.parameter_start
  )
    return starts_function_type(scanner, lexer) &&
      emit(lexer, valid, FUNCTION_TYPE_START);
  if (first == '(' && valid[ARROW_PARAMETER_OPEN]) {
    lexer->mark_end(lexer);
    return skip_layout(lexer, false) &&
      next_name(lexer, text, &escaped) &&
      member_modifier(text) &&
      strcmp(text, "async") &&
      next_word(lexer, "satisfies", true) &&
      emit(lexer, valid, ARROW_PARAMETER_OPEN);
  }
  bool await = !strcmp(text, "await");
  bool yield = !strcmp(text, "yield");
  if (
    await &&
    scanner->function_mode == MODULE_CONTEXT &&
    valid[MODULE_AWAIT_START] &&
    skip_layout(lexer, false) &&
    is_one_of(",}=", lexer->lookahead)
  )
    return emit(lexer, valid, MODULE_AWAIT_START);
  if (!has_escape) lexer->mark_end(lexer);
  if (escaped && !has_escape) return emit(lexer, valid, UNICODE_IDENTIFIER);
  if (
    await &&
    !escaped &&
    scanner->function_mode >= TRACK_ASYNC &&
    emit(lexer, valid, AWAIT_PROPERTY)
  )
    return true;
  bool ordinary = (await || yield) && !active_keyword(scanner, text);
  if (ordinary && valid[CONTEXTUAL_IDENTIFIER]) {
    if (
      valid[await ? AWAIT : YIELD] &&
      !valid[ASSERTS_START] &&
      contextual_operand(lexer)
    )
      return escaped && emit(lexer, valid, ESCAPED_CONTEXTUAL_NAME_START);
    if (escaped) return emit(lexer, valid, ESCAPED_IDENTIFIER_START);
    if (await && emit(lexer, valid, AWAIT_REFERENCE)) return true;
    return emit(lexer, valid, CONTEXTUAL_IDENTIFIER);
  }
  if (escaped) {
    if (!strcmp(text, "this") && emit(lexer, valid, ESCAPED_THIS_START))
      return true;
    if (!strcmp(text, "target") && emit(lexer, valid, ESCAPED_TARGET_START))
      return true;
    if (!strcmp(text, "meta") && emit(lexer, valid, ESCAPED_META_START))
      return true;
    bool contextual = (await || yield) && !ordinary;
    if (contextual && emit(lexer, valid, ESCAPED_CONTEXTUAL_NAME_START))
      return true;
    if (
      contextual ||
      reserved_word(text) ||
      (valid[INTRINSIC] &&
        !strcmp(text, "intrinsic") &&
        intrinsic_keyword(lexer))
    )
      return emit(lexer, valid, ESCAPED_RESERVED_IDENTIFIER_START);
    if (listed(text, predefined_types, LENGTH(predefined_types)))
      return emit(lexer, valid, ESCAPED_PREDEFINED_NAME_START);
    if (listed(text, type_operators, LENGTH(type_operators)))
      return emit(lexer, valid, ESCAPED_TYPE_OPERATOR_START);
    if (!strcmp(text, "type")) return emit(lexer, valid, ESCAPED_TYPE_START);
    return emit(lexer, valid, ESCAPED_IDENTIFIER_START);
  }
  if (!strcmp(text, "?.")) return emit(lexer, valid, OPTIONAL_CHAIN_OPERATOR);
  if (same_line == AS_OPERATOR || same_line == SATISFIES_OPERATOR) {
    if (
      skip_layout(lexer, false) && take(lexer, '=') && lexer->lookahead == '>'
    )
      return false;
  }
  if (angle && same_line == TOKEN_COUNT)
    return scan_angle(scanner, lexer, valid, open_angle);
  if (same_line != TOKEN_COUNT) return emit(lexer, valid, same_line);
  if (arrow) return emit(lexer, valid, ARROW);
  bool plus = first == '+';
  if (postfix)
    return emit(lexer, valid, plus ? POSTFIX_INCREMENT : POSTFIX_DECREMENT);
  if ((plus || first == '-') && text[1] == 0)
    return emit(lexer, valid, plus ? PLUS : MINUS);
  return false;
}

static inline bool comment_piece(TSLexer *lexer, const bool *valid) {
  if (valid[LINE_COMMENT_END]) {
    if (lexer->lookahead < 0) return false;
    bool empty = lexer->eof(lexer) || line_end(lexer->lookahead);
    skip_to_line_end(lexer);
    lexer->mark_end(lexer);
    if (lexer->lookahead >= 0x80) advance(lexer);
    return emit(lexer, valid, empty ? LINE_COMMENT_END : COMMENT_TEXT);
  }
  bool text = false;
  while (source_character(lexer)) {
    if (lexer->lookahead == '*') {
      lexer->mark_end(lexer);
      advance(lexer);
      if (take(lexer, '/')) {
        if (text) return emit(lexer, valid, COMMENT_TEXT);
        lexer->mark_end(lexer);
        return emit(lexer, valid, BLOCK_COMMENT_END);
      }
    } else advance(lexer);
    text = true;
  }
  return false;
}

static inline bool identifier_part(TSLexer *lexer, const bool *valid) {
  bool private_name = valid[PRIVATE_NAME_TEXT];
  if (private_name) {
    if (!take(lexer, '#')) return false;
    lexer->mark_end(lexer);
  }
  if (!private_name && take(lexer, '\\')) {
    if (!take(lexer, 'u')) return false;
    lexer->mark_end(lexer);
    return emit(lexer, valid, IDENTIFIER_ESCAPE_START);
  }
  bool any = private_name;
  while (!lexer->eof(lexer)) {
    uint32_t c = (uint32_t)lexer->lookahead;
    if (!is_lead_surrogate(c) && !identifier_kind(c)) break;
    if (!identifier_kind(take_scalar(lexer))) break;
    any = true;
    lexer->mark_end(lexer);
  }
  if (!any) return emit(lexer, valid, IDENTIFIER_END);
  return emit(lexer, valid, private_name ? PRIVATE_NAME_TEXT : IDENTIFIER_TEXT);
}

static inline bool
scan_javascript(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  if (valid[ERROR_SENTINEL]) {
    if (scanner->regexp.mode == JAVASCRIPT && take(lexer, '/'))
      return scan_slash(scanner, lexer, valid);
    return scanner->regexp.mode != JAVASCRIPT &&
      !scanner->regexp.has_inner_slash &&
      lexer->lookahead == '/' &&
      close_regexp(&scanner->regexp, lexer, valid);
  }
  if (valid[IDENTIFIER_TEXT] || valid[PRIVATE_NAME_TEXT]) {
    lexer->mark_end(lexer);
    return identifier_part(lexer, valid);
  }
  if (valid[LINE_COMMENT_END] || valid[BLOCK_COMMENT_END])
    return comment_piece(lexer, valid);
  if (scanner->regexp.mode != JAVASCRIPT) {
    if (expects_pattern(valid))
      return scan_regexp(&scanner->regexp, lexer, valid);
    if (!expects_javascript(valid)) return false;
    scanner->regexp = (RegexpState){0};
  }
  if (valid[SIMPLE_ESCAPE] && lexer->lookahead == '\\')
    return scan_escape(lexer, valid);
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
  TSSymbol symbol = lexer->result_symbol;
  if (
    symbol == PARAMETER_DECORATORS_START || symbol == PARAMETER_DECORATORS_END
  ) {
    static const unsigned char switch_await[] = {
      [ASYNC_FUNCTION] = ORDINARY_FUNCTION,
      [ORDINARY_FUNCTION] = ASYNC_FUNCTION,
      [GENERATOR_FUNCTION] = ASYNC_GENERATOR_FUNCTION,
      [ASYNC_GENERATOR_FUNCTION] = GENERATOR_FUNCTION,
      [MODULE_CONTEXT] = MODULE_CONTEXT,
      [TRACK_ASYNC] = TRACK_ORDINARY,
      [TRACK_ORDINARY] = TRACK_ASYNC,
      [TRACK_GENERATOR] = TRACK_ASYNC_GENERATOR,
      [TRACK_ASYNC_GENERATOR] = TRACK_GENERATOR,
    };
    next.function_mode = switch_await[next.function_mode];
  }
  if (
    symbol != DIVIDE &&
    symbol != SAME_LINE_BRACKET &&
    (symbol != WHITESPACE || next.after_line_break)
  )
    next.pending_slashes = 0;
  bool layout = symbol == WHITESPACE ||
    (symbol >= LINE_COMMENT_START && symbol <= BLOCK_COMMENT_END);
  if (
    next.unclosed_angles &&
    !layout &&
    symbol != LESS_THAN &&
    symbol != DOTTED_NAME_START &&
    symbol != UNICODE_IDENTIFIER &&
    symbol != ESCAPED_IDENTIFIER_START &&
    symbol != HEX4_DIGITS &&
    symbol != CODE_POINT &&
    !(symbol >= IDENTIFIER_TEXT && symbol <= IDENTIFIER_END)
  )
    next.unclosed_angles = 0;
  if (
    !layout &&
    symbol != END_CONCISE &&
    symbol != ITERATION_SEPARATOR &&
    symbol != DECLARATION_END &&
    !(symbol >= RESTORE_ASYNC && symbol <= RESTORE_TRACK_ASYNC_GENERATOR)
  )
    next.after_line_break = false;
  if (symbol != END_LINE_BREAK) next.line_start_is = false;
  *scanner = next;
  return true;
}

const TSLanguage *tree_sitter_typescript(void);

static uint16_t
parse_entry(const TSLanguage *lang, TSStateId state, TSSymbol symbol) {
  if (state < lang->large_state_count)
    return lang->parse_table[state * lang->symbol_count + symbol];
  const uint16_t *row = lang->small_parse_table +
    lang->small_parse_table_map[state - lang->large_state_count];
  unsigned groups = *row++;
  while (groups--) {
    uint16_t value = *row++, count = *row++;
    for (unsigned i = 0; i < count; ++i)
      if (*row++ == symbol) return value;
  }
  return 0;
}

static TSStateId
shift_target(const TSLanguage *lang, TSStateId state, enum Token token) {
  unsigned entry =
    parse_entry(lang, state, lang->external_scanner.symbol_map[token]);
  const TSParseActionEntry *actions = &lang->parse_actions[entry];
  for (unsigned i = 1; i <= actions->entry.count; ++i)
    if (actions[i].action.type == TSParseActionTypeShift)
      return actions[i].action.shift.state;
  return 0;
}

static TypeLookahead type_lookahead(const TSLanguage *lang) {
  TypeLookahead types = {0};
  for (TSSymbol i = lang->token_count; i < lang->symbol_count; ++i) {
    const char *name = lang->symbol_names[i];
    if (!strcmp(name, "_expression_type_list")) types.list = i;
    else if (!strcmp(name, "formal_parameters"))
      types.parameters = lang->public_symbol_map[i];
    else if (!strcmp(name, "_function_type_parameter_tail"))
      types.parameter_tail = i;
    else if (!strcmp(name, "parameter_property"))
      types.parameter_property = lang->public_symbol_map[i];
    else if (!strcmp(name, "array_pattern")) types.array_pattern = i;
    else if (!strcmp(name, "object_pattern")) types.object_pattern = i;
  }
  for (
    TSStateId i = 1;
    i < lang->state_count && !(types.start && types.parameter_start);
    ++i
  ) {
    if (!types.start) {
      TSStateId head = shift_target(lang, i, COMMITTED_TYPE_ANGLE);
      if (head && shift_target(lang, head, TYPE_ARGUMENT_START))
        types.start = head;
    }
    if (!types.parameter_start) {
      TSStateId head = shift_target(lang, i, BEGIN_ASYNC_TO_ORDINARY);
      if (head && parse_entry(lang, head, types.parameter_tail))
        types.parameter_start = head;
    }
  }
  return types;
}

typedef struct {
  TSLexer lexer;
  TSLexer *source;
  Array(int32_t) text;
  uint32_t pos, end;
} TypeInput;

static bool type_eof(const TSLexer *lexer) {
  const TypeInput *input = (const TypeInput *)lexer;
  return input->pos == input->text.size && input->source->eof(input->source);
}

static void type_seek(TypeInput *input, uint32_t pos) {
  input->pos = pos;
  input->lexer.lookahead = pos < input->text.size ? input->text.contents[pos]
                                                  : input->source->lookahead;
}

static void type_advance(TSLexer *lexer, bool skip) {
  (void)skip;
  TypeInput *input = (TypeInput *)lexer;
  if (input->pos == input->text.size) {
    if (type_eof(lexer)) return;
    array_push(&input->text, input->source->lookahead);
    advance(input->source);
  }
  type_seek(input, input->pos + 1);
}

static void type_mark_end(TSLexer *lexer) {
  TypeInput *input = (TypeInput *)lexer;
  input->end = input->pos;
}

typedef struct {
  TSStateId state;
  TSSymbol node;
} TypeFrame;

typedef struct {
  Array(TypeFrame) states;
  ScannerState scanner;
  uint32_t pos;
} TypePath;

typedef struct {
  TSSymbol symbol;
  ScannerState scanner;
  uint32_t end;
} TypeToken;

static TypeToken
type_token(const TSLanguage *lang, TypeInput *input, const TypePath *path) {
  TSStateId state = array_back(&path->states)->state;
  TSLexerMode mode = lang->lex_modes[state];
  TypeToken token = {
    .symbol = ts_builtin_sym_error,
    .scanner = path->scanner,
    .end = path->pos
  };
  if (mode.lex_state == UINT16_MAX) {
    token.symbol = ts_builtin_sym_end;
    return token;
  }
  TSLexer *lexer = &input->lexer;
  type_seek(input, path->pos);
  input->end = UINT32_MAX;
  if (
    mode.external_lex_state &&
    scan(
      &token.scanner,
      lexer,
      lang->external_scanner.states +
        mode.external_lex_state * lang->external_token_count
    )
  ) {
    token.symbol = lang->external_scanner.symbol_map[lexer->result_symbol];
    token.end = input->end == UINT32_MAX ? input->pos : input->end;
    return token;
  }
  type_seek(input, path->pos);
  if (!lang->lex_fn(lexer, mode.lex_state)) return token;
  token.symbol = lexer->result_symbol;
  token.end = input->end;
  if (token.symbol == lang->keyword_capture_token) {
    type_seek(input, path->pos);
    if (lang->keyword_lex_fn(lexer, 0) && input->end == token.end) {
      TSSymbol word = lexer->result_symbol;
      if (parse_entry(lang, state, word)) token.symbol = word;
      else {
        const TSSymbol *reserved = lang->reserved_words +
          mode.reserved_word_set_id * lang->max_reserved_word_set_size;
        for (
          unsigned i = 0; i < lang->max_reserved_word_set_size && reserved[i];
          ++i
        )
          if (reserved[i] == word) token.symbol = word;
      }
    }
  }
  return token;
}

static unsigned type_action(
  const TSLanguage *lang,
  TypeInput *input,
  const TypePath *path,
  TypeToken *token,
  TSStateId type_start,
  enum LookaheadGoal goal
) {
  TSStateId state = array_back(&path->states)->state;
  unsigned entry = token->symbol == ts_builtin_sym_error
    ? 0
    : parse_entry(lang, state, token->symbol);
  if (goal == PARAMETER_PATTERN) return entry;
  type_seek(input, path->pos);
  int32_t next = input->lexer.lookahead;
  const TSSymbol *symbols = lang->external_scanner.symbol_map;
  if (token->symbol == symbols[ESCAPED_TYPE_OPERATOR_START]) {
    char word[16];
    bool escaped;
    if (!read_identifier(&input->lexer, word, &escaped, NULL)) return entry;
    for (TSSymbol i = 1; i < lang->token_count; ++i) {
      if (strcmp(lang->symbol_names[i], word)) continue;
      unsigned action = parse_entry(lang, state, i);
      if (!action) return entry;
      token->symbol = i;
      token->end = input->pos;
      return action;
    }
    return entry;
  }
  if (entry) {
    if (
      next == '<' &&
      token->symbol == symbols[END_LINE_BREAK] &&
      parse_entry(lang, state, symbols[MISSING_TYPE_OPERAND])
    )
      return 0;
    if (
      next != '.' ||
      token->end != path->pos + 1 ||
      !parse_entry(lang, state, symbols[MISSING_SIGNATURE_RESULT])
    )
      return entry;
    type_seek(input, token->end);
    if (is_ascii_digit(input->lexer.lookahead)) return entry;
    type_seek(input, path->pos);
  }
  static const enum Token repairs[] = {
    MISSING_TYPE_PARENTHESIS,
    MISSING_TYPE_ANGLE,
    MISSING_SIGNATURE_ANGLE,
    MISSING_SIGNATURE_PARAMETERS,
    MISSING_SIGNATURE_ARROW,
    MISSING_FUNCTION_ARROW,
    INVALID_TYPE_ESCAPE,
    MISSING_SIGNATURE_RESULT,
    MISSING_TYPE_OPERAND,
    REQUIRED_TYPE_NAME,
    MISSING_TYPE_SEPARATOR,
    BINDING_MODIFIER_START,
    INVALID_SIGNATURE_PARAMETER
  };
  for (unsigned i = 0; i < LENGTH(repairs); ++i) {
    enum Token repair = repairs[i];
    TSSymbol symbol = symbols[repair];
    entry = parse_entry(lang, state, symbol);
    if (!entry) continue;
    type_seek(input, path->pos);
    uint32_t end = path->pos;
    switch (repair) {
      case MISSING_TYPE_PARENTHESIS:
        if (next == '(') break;
        if (next == 'a' && !next_word(&input->lexer, "abstract", false))
          continue;
        if (!next_word(&input->lexer, "new", false)) continue;
        break;
      case MISSING_TYPE_ANGLE:
      case MISSING_SIGNATURE_ANGLE:
        if (next != ')' && !(repair == MISSING_SIGNATURE_ANGLE && next == '<'))
          continue;
        break;
      case MISSING_SIGNATURE_PARAMETERS:
        if (next == '(') continue;
        break;
      case MISSING_FUNCTION_ARROW:
        if (!is_one_of(">,)]}", next)) continue;
        break;
      case MISSING_SIGNATURE_RESULT:
      case MISSING_TYPE_OPERAND:
        if (is_one_of(">,)]}", next)) break;
        if (repair == MISSING_TYPE_OPERAND && is_one_of("|&", next)) break;
        if (next != '<' && !(repair == MISSING_SIGNATURE_RESULT && next == '.'))
          continue;
        symbol = lang->keyword_capture_token;
        entry = parse_entry(lang, state, symbol);
        if (!entry) continue;
        break;
      case REQUIRED_TYPE_NAME:
        if (next != ')') continue;
        break;
      case MISSING_TYPE_SEPARATOR:
        if (!identifier_kind((uint32_t)next) && !is_one_of("([{'\".|&*<", next))
          continue;
        break;
      case BINDING_MODIFIER_START: {
        char word[16];
        bool escaped;
        if (
          !read_identifier(&input->lexer, word, &escaped, NULL) ||
          !reserved_type_parameter_modifier(word)
        )
          continue;
        symbol = lang->keyword_capture_token;
        entry = parse_entry(lang, state, symbol);
        if (!entry) continue;
        end = input->pos;
        break;
      }
      case INVALID_SIGNATURE_PARAMETER:
        if (is_one_of("|&*<", next)) {
          advance(&input->lexer);
          if (input->lexer.lookahead == next || input->lexer.lookahead == '=')
            continue;
          end = input->pos;
        } else {
          if (
            !lang->keyword_lex_fn(&input->lexer, 0) ||
            !parse_entry(
              lang,
              shift_target(lang, type_start, TYPE_ARGUMENT_START),
              input->lexer.result_symbol
            )
          )
            continue;
          end = input->end;
          type_seek(input, end);
          if (
            end <= path->pos ||
            identifier_kind((uint32_t)input->lexer.lookahead) ||
            input->lexer.lookahead == '\\'
          )
            continue;
        }
        break;
      default:
        break;
    }
    *token =
      (TypeToken){.symbol = symbol, .scanner = path->scanner, .end = end};
    return entry;
  }
  return 0;
}

enum TypeStep { TYPE_DEAD, TYPE_CONTINUE, TYPE_COMPLETE };

static enum TypeStep type_step(
  const TSLanguage *lang,
  TypePath *path,
  TSParseAction action,
  const TypeToken *token,
  const TypeLookahead *types,
  TypeInput *input,
  enum LookaheadGoal goal
) {
  if (
    goal == TYPE_ARGUMENTS &&
    (path->states.size == 1 ||
      (path->states.size == 2 &&
        array_back(&path->states)->node == types->list))
  ) {
    type_seek(input, path->pos);
    if (input->lexer.lookahead == '>')
      return can_close_instantiation(&input->lexer, true) ? TYPE_COMPLETE
                                                          : TYPE_DEAD;
  }
  if (action.type == TSParseActionTypeShift) {
    if (!action.shift.extra) {
      if (
        token->symbol ==
          lang->external_scanner.symbol_map[MISSING_FUNCTION_ARROW] &&
        array_back(&path->states)->node != types->parameters
      )
        return TYPE_DEAD;
      array_push(&path->states, ((TypeFrame){.state = action.shift.state}));
    } else if (
      path->pos == token->end &&
      path->scanner.after_line_break == token->scanner.after_line_break
    )
      return TYPE_DEAD;
    path->pos = token->end;
    path->scanner = token->scanner;
    return TYPE_CONTINUE;
  }
  if (
    action.type != TSParseActionTypeReduce ||
    action.reduce.child_count >= path->states.size
  )
    return TYPE_DEAD;
  unsigned count = action.reduce.child_count;
  if (
    lang->lex_modes[array_back(&path->states)->state].lex_state == UINT16_MAX
  ) {
    path->states.size -= count;
    return TYPE_CONTINUE;
  }
  const TypeFrame *children = path->states.contents + path->states.size - count;
  TSSymbol node = action.reduce.symbol;
  if (lang->public_symbol_map[node] == types->parameter_property) {
    node = children[count - 1].node;
  } else if (node == types->parameter_tail) {
    static const char *const marked_parameters[] = {
      "assignment_pattern",
      "rest_pattern",
      "typed_parameter",
      "_parameter_property_binding"
    };
    if (
      count != 2 ||
      listed(
        lang->symbol_names[children[0].node],
        marked_parameters,
        LENGTH(marked_parameters)
      )
    )
      node = 0;
  } else if (lang->public_symbol_map[node] == types->parameters) {
    node =
      children[count - 2].node == types->parameter_tail ? 0 : types->parameters;
  } else if (
    node != types->list && !lang->symbol_metadata[node].visible && count == 1
  )
    node = children[0].node;
  path->states.size -= count;
  if (
    goal == PARAMETER_PATTERN &&
    path->states.size == 1 &&
    (action.reduce.symbol == types->array_pattern ||
      action.reduce.symbol == types->object_pattern)
  ) {
    type_seek(input, path->pos);
    return closes_function_head(&input->lexer) ? TYPE_COMPLETE : TYPE_DEAD;
  }
  TSStateId next =
    parse_entry(lang, array_back(&path->states)->state, action.reduce.symbol);
  if (!next) return TYPE_DEAD;
  array_push(&path->states, ((TypeFrame){.state = next, .node = node}));
  return TYPE_CONTINUE;
}

static bool matches_lookahead(
  const ScannerState *scanner,
  TSLexer *lexer,
  enum LookaheadGoal goal,
  uint32_t *unclosed
) {
  const TSLanguage *lang = tree_sitter_typescript();
  TypeInput input = {
    .lexer =
      {.lookahead = lexer->lookahead,
        .advance = type_advance,
        .mark_end = type_mark_end,
        .eof = type_eof},
    .source = lexer
  };
  if (unclosed) {
    *unclosed = unclosed_angles(&input.lexer);
    if (*unclosed) {
      array_delete(&input.text);
      return false;
    }
    type_seek(&input, 0);
  }
  TypePath path = {.scanner = {.function_mode = scanner->function_mode}};
  TSStateId start = scanner->types.parameter_start;
  if (goal == TYPE_ARGUMENTS) {
    start = scanner->types.start;
    path.scanner.types = scanner->types;
    path.scanner.types.start = 0;
  }
  array_push(&path.states, ((TypeFrame){.state = start}));
  Array(TypePath) pending = array_new();
  bool complete = false;
  for (;;) {
    TypeToken token = type_token(lang, &input, &path);
    unsigned entry = type_action(lang, &input, &path, &token, start, goal);
    const TSParseActionEntry *actions = &lang->parse_actions[entry];
    unsigned count = actions->entry.count;
    enum TypeStep step = TYPE_DEAD;
    while (count > 1) {
      if (
        actions[count].action.type == TSParseActionTypeShift &&
        actions[count].action.shift.repetition
      ) {
        --count;
        continue;
      }
      TypePath branch = {.scanner = path.scanner, .pos = path.pos};
      array_assign(&branch.states, &path.states);
      step = type_step(
        lang,
        &branch,
        actions[count--].action,
        &token,
        &scanner->types,
        &input,
        goal
      );
      if (step == TYPE_CONTINUE) array_push(&pending, branch);
      else array_delete(&branch.states);
      if (step == TYPE_COMPLETE) break;
    }
    if (count && step != TYPE_COMPLETE)
      step = type_step(
        lang,
        &path,
        actions[1].action,
        &token,
        &scanner->types,
        &input,
        goal
      );
    if (step == TYPE_CONTINUE) continue;
    array_delete(&path.states);
    if (step == TYPE_COMPLETE || !pending.size) {
      complete = step == TYPE_COMPLETE;
      break;
    }
    path = array_pop(&pending);
  }
  for (unsigned i = 0; i < pending.size; ++i)
    array_delete(&pending.contents[i].states);
  array_delete(&pending);
  array_delete(&input.text);
  return complete;
}

void *tree_sitter_typescript_external_scanner_create(void) {
  ScannerState *scanner = ts_calloc(1, sizeof(ScannerState));
  scanner->function_mode = MODULE_CONTEXT;
  scanner->types = type_lookahead(tree_sitter_typescript());
  return scanner;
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
