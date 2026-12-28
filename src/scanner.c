#include <stdint.h>
#include <string.h>

#include "tokens.h"
#include "tree_sitter/alloc.h"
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

static inline bool at_eof(TSLexer *lexer) {
  return lexer->lookahead == 0 && lexer->eof(lexer);
}

static inline bool source_character(TSLexer *lexer) {
  return lexer->lookahead >= 0 && !at_eof(lexer);
}

static inline bool line_end(int32_t c) {
  return set_contains(line_terminators, LENGTH(line_terminators), c);
}

static inline bool whitespace(int32_t c) {
  return set_contains(whitespace_ranges, LENGTH(whitespace_ranges), c);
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

static inline unsigned regexp_identifier_kind(uint32_t c) {
  return lookup_identifier(c, regexp_id_ranges, LENGTH(regexp_id_ranges));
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

static inline bool string_escape_tail(TSLexer *lexer) {
  int32_t c = (int32_t)take_scalar(lexer);
  if (c == '\r') take(lexer, '\n');
  if (c == '0' && is_ascii_digit(lexer->lookahead)) {
    advance(lexer);
    return false;
  }
  return c == '0' || !is_ascii_digit(c);
}

static inline uint32_t lookahead_scalar(TSLexer *lexer) {
  uint32_t c = (uint32_t)lexer->lookahead;
  return is_lead_surrogate(c) ? take_scalar(lexer) : c;
}

static inline bool starts_supplementary(int32_t c) {
  return c > 0xffff || is_lead_surrogate((uint32_t)c);
}

static inline bool surrogate_or_supplementary(int32_t c) {
  return starts_supplementary(c) || is_trail_surrogate((uint32_t)c);
}

static inline bool identifier_candidate(int32_t c) {
  return c == '\\' ||
    starts_supplementary(c) ||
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
    } else if (starts_supplementary((int32_t)c)) {
      c = take_scalar(lexer);
      if (identifier_kind(c) < minimum) return false;
      *external = true;
    } else {
      if (identifier_kind(c) < minimum) break;
      advance(lexer);
    }
    // No keyword or operator contains an underscore.
    if (length < 15) word[length++] = c < 128 ? (char)c : '_';
    minimum = 1;
  } while (!at_eof(lexer));
  word[length] = 0;
  return minimum == 1;
}

static inline bool read_name_text(
  TSLexer *lexer,
  unsigned (*kind)(uint32_t),
  unsigned minimum,
  bool any_supplementary
) {
  bool any = false;
  while (!at_eof(lexer)) {
    int32_t c = lexer->lookahead;
    if (!starts_supplementary(c) && kind((uint32_t)c) < minimum) break;
    uint32_t scalar = take_scalar(lexer);
    if (!(any_supplementary && scalar > 0xffff) && kind(scalar) < minimum)
      break;
    lexer->mark_end(lexer);
    minimum = 1;
    any = true;
  }
  if (lexer->lookahead >= 0x80) advance(lexer);
  return any;
}

static inline bool
listed(const char *word, const char *const *words, size_t count) {
  for (size_t i = 0; i < count; i++)
    if (*word == *words[i] && !strcmp(word, words[i])) return true;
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
    {"class", "delete", "instanceof", "super"};
  return !listed(word, expression_keywords, LENGTH(expression_keywords));
}

static bool reserved_modifier(const char *word) {
  static const char *const modifiers[] = {"const", "default", "export", "in"};
  return listed(word, modifiers, LENGTH(modifiers));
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
  return valid[RX_SOURCE_CHARACTER] ||
    valid[RX_NAME_START] ||
    valid[RX_NAME_PART] ||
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
    NO_END,
    CALL,
    BRACKET,
    BRACE,
    STAR,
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

static inline bool scan_source_character(TSLexer *lexer, const bool *valid) {
  take_scalar(lexer);
  return emit(lexer, valid, RX_SOURCE_CHARACTER);
}

static inline bool
close_regexp(RegexpState *regexp, TSLexer *lexer, const bool *valid) {
  advance(lexer);
  lexer->mark_end(lexer);
  enum Token close = regexp_identifier_kind(lookahead_scalar(lexer))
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
  if (valid[RX_SOURCE_CHARACTER] && (c == 0 || surrogate_or_supplementary(c)))
    return scan_source_character(lexer, valid);
  bool any_pair = regexp->mode == REGEXP_ORDINARY;
  if (
    valid[RX_NAME_START] &&
    read_name_text(lexer, regexp_identifier_kind, 2, any_pair)
  )
    return emit(lexer, valid, RX_NAME_START);
  if (
    valid[RX_NAME_PART] &&
    read_name_text(lexer, regexp_identifier_kind, 1, any_pair)
  )
    return emit(lexer, valid, RX_NAME_PART);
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

// Keep in sync with outerModes in grammar.js.
enum FunctionMode {
  ASYNC_FUNCTION,
  ORDINARY_FUNCTION,
  GENERATOR_FUNCTION,
  ASYNC_GENERATOR_FUNCTION,
  MODULE_CONTEXT,
  FUNCTION_MODE_COUNT = MODULE_CONTEXT
};

enum AmbientScope {
  NOT_AMBIENT,
  AMBIENT_CLASS,
  AMBIENT_CLASS_DECORATORS,
  AMBIENT_OPERANDS
};

enum LookaheadGoal {
  TYPE_ARGUMENTS,
  ASSERTED_TYPE,
  PARAMETER_PATTERN,
  ARROW_TYPE_PARAMETERS,
  ARROW_PARAMETERS,
  ASYNC_ARROW_PARAMETERS,
  ARROW_RETURN_TYPE,
  BRANCH_ARROW_BODY,
  ASYNC_BRANCH_ARROW_BODY,
  CONDITION,
  ASSIGNMENT_ARRAY_PATTERN,
  ASSIGNMENT_OBJECT_PATTERN,
  LOOKAHEAD_GOAL_COUNT
};

typedef struct {
  TSStateId start[LOOKAHEAD_GOAL_COUNT];
  TSSymbol array_pattern, object_pattern, close_angle;
  uint32_t depth;
} TypeLookahead;

typedef struct {
  TypeLookahead types;
  uint32_t unclosed_angles;
  RegexpState regexp;
  uint32_t pending_slashes;
  bool after_line_break;
  bool line_start_is;
  bool query_shift;
  bool no_end;
  bool comment_covered;
  bool async_declaration;
  unsigned char ambient;
  unsigned char function_mode;
} ScannerState;

static inline bool
scan_slash(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  if (valid[DIVIDE_ASSIGN] && take(lexer, '=')) {
    lexer->mark_end(lexer);
    return emit(lexer, valid, DIVIDE_ASSIGN);
  }
  bool recovering = valid[ERROR_SENTINEL];
  if (recovering && (!valid[DIVIDE] || is_one_of("/*", lexer->lookahead)))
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
    if (at_eof(lexer) || line_end(c)) break;
    advance(lexer);
    if (c == '\\') {
      if (at_eof(lexer) || line_end(lexer->lookahead)) break;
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
    if (!at_eof(lexer) && !is_one_of("]/", lexer->lookahead)) return false;
    if (!emit(lexer, valid, RX_OPEN_ORDINARY)) return false;
    scanner->regexp = next;
    return true;
  }
  if (recovering) return false;
  for (;;) {
    advance(lexer);
    uint32_t c = lookahead_scalar(lexer);
    if (!regexp_identifier_kind(c)) break;
    if (!is_one_of("dgimsuvy", (int32_t)c)) return false;
    if (c == 'u' || c == 'v') {
      unsigned char mode = c == 'u' ? REGEXP_U : REGEXP_V;
      if (next.mode != REGEXP_ORDINARY && next.mode != mode) return false;
      next.mode = mode;
    }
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
    !scanner->query_shift &&
    !scanner->no_end &&
    !scanner->comment_covered &&
    !scanner->async_declaration &&
    !scanner->ambient &&
    scanner->function_mode == MODULE_CONTEXT
  )
    return 0;
  buffer[0] = (char)(regexp->mode |
    (scanner->query_shift << 2) |
    (scanner->no_end << 3) |
    (scanner->comment_covered << 4) |
    (scanner->async_declaration << 5) |
    (scanner->ambient << 6));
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
    ((unsigned char)buffer[1] >> 4) > MODULE_CONTEXT
  )
    return;
  regexp->mode = buffer[0] & 3;
  scanner->query_shift = (buffer[0] & 4) != 0;
  scanner->no_end = (buffer[0] & 8) != 0;
  scanner->comment_covered = (buffer[0] & 16) != 0;
  scanner->async_declaration = (buffer[0] & 32) != 0;
  scanner->ambient = (unsigned char)buffer[0] >> 6;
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
  while (!at_eof(lexer)) {
    int32_t c = lexer->lookahead;
    advance(lexer);
    if (star && c == '/') return true;
    star = c == '*';
    *newline |= line_end(c);
  }
  return false;
}

enum { NEXT_EOF = -1, NEXT_OPERATOR = -2 };

typedef struct {
  int32_t first;
  char text[16];
  bool eof;
  bool layout;
  bool newline;
  bool word;
  // Includes supplementary characters even without an escape.
  bool escaped;
  bool has_escape;
  bool breaks;
  bool operand;
  bool separates;
  enum Token angle;
} NextToken;

static inline bool spells(const NextToken *next, const char *text) {
  return !memcmp(next->text, text, strlen(text) + 1);
}

static inline bool keyword(const NextToken *next, const char *text) {
  return !next->escaped && spells(next, text);
}

static inline int32_t next_significant(TSLexer *lexer, bool *newline) {
  for (;;) {
    while (whitespace(lexer->lookahead)) {
      *newline |= line_end(lexer->lookahead);
      advance(lexer);
    }
    if (at_eof(lexer)) return NEXT_EOF;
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

static bool import_angle(TSLexer *lexer) {
  return take(lexer, '<') && !is_one_of("<=", lexer->lookahead);
}

static bool import_expression(TSLexer *lexer) {
  return skip_layout(lexer, false) &&
    (is_one_of("(.", lexer->lookahead) || import_angle(lexer));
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
      (!strcmp(text, "as") ||
        !strcmp(text, "satisfies") ||
        (!strcmp(text, "import") && !import_expression(lexer)) ||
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
      return newline || !is_ascii_digit(second);
    case '!':
      return newline || second == '=';
    default:
      return newline || !(is_ascii_digit(next) || is_one_of("[~\"'#{@", next));
  }
}

static inline bool next_name(TSLexer *lexer, char word[16], bool *escaped) {
  return identifier_candidate(lexer->lookahead) &&
    read_identifier(lexer, word, escaped, NULL);
}

static inline bool
next_word(TSLexer *lexer, const char *expected, bool same_line) {
  char word[16];
  bool escaped;
  return skip_layout(lexer, same_line) &&
    next_name(lexer, word, &escaped) &&
    !strcmp(word, expected);
}

static bool arrow_ahead(TSLexer *lexer, bool same_line) {
  return skip_layout(lexer, same_line) &&
    take(lexer, '=') &&
    lexer->lookahead == '>';
}

static bool skip_regexp(TSLexer *lexer);
static bool matches_lookahead(
  const ScannerState *scanner,
  TSLexer *lexer,
  enum LookaheadGoal goal,
  uint32_t *unclosed
);
static bool matches_pattern(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  int32_t opener
);

static bool number_ahead(TSLexer *lexer) {
  return is_ascii_digit(lexer->lookahead) ||
    (take(lexer, '.') && is_ascii_digit(lexer->lookahead));
}

static bool same_line_operand(TSLexer *lexer) {
  bool newline = false;
  int32_t c = next_significant(lexer, &newline);
  return c > 0 &&
    !newline &&
    (identifier_candidate(c) || is_one_of("#'\"", c) || number_ahead(lexer));
}

static bool ambient_operand(const ScannerState *scanner, TSLexer *lexer) {
  bool updates = false;
  for (;;) {
    bool newline = false;
    int32_t c = next_significant(lexer, &newline);
    if (c == NEXT_OPERATOR) return skip_regexp(lexer);
    if (identifier_candidate(c)) {
      char word[16];
      bool escaped;
      return next_name(lexer, word, &escaped) &&
        strcmp(word, "in") &&
        strcmp(word, "instanceof");
    }
    if (take(lexer, '('))
      return skip_layout(lexer, false) && lexer->lookahead != ')';
    if (!is_one_of("+-~!<", c))
      return is_one_of("#'\"`[{@", c) || number_ahead(lexer);
    if (updates) return false;
    advance(lexer);
    if (c == '<') return matches_lookahead(scanner, lexer, ASSERTED_TYPE, NULL);
    updates = is_one_of("+-", c) && take(lexer, c);
  }
}

// Whether `await` is an operator only in front of an operand.
static inline bool operand_decides(const ScannerState *scanner) {
  return scanner->function_mode == MODULE_CONTEXT &&
    scanner->ambient == AMBIENT_OPERANDS;
}

static inline bool
active_keyword(const ScannerState *scanner, const char *name) {
  unsigned mode = scanner->function_mode;
  if (!strcmp(name, "await"))
    return (mode == MODULE_CONTEXT && !scanner->ambient) ||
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

static inline bool member_modifier(const char *word) {
  return listed(word, type_member_modifiers, LENGTH(type_member_modifiers));
}

static inline bool
unreserved_name(const ScannerState *scanner, const char *name) {
  return !reserved_word(name) && contextual_name_allowed(scanner, name);
}

static bool index_signature_ahead(const ScannerState *scanner, TSLexer *lexer) {
  if (!skip_layout(lexer, false)) return false;
  if (lexer->lookahead == ']') return true;
  if (take(lexer, '.')) return take(lexer, '.') && take(lexer, '.');
  char name[16];
  bool escaped;
  if (!next_name(lexer, name, &escaped)) return false;
  bool modifier = member_modifier(name);
  if (
    (!modifier && !unreserved_name(scanner, name)) || !skip_layout(lexer, false)
  )
    return false;
  if (modifier && identifier_candidate(lexer->lookahead))
    return next_name(lexer, name, &escaped) && unreserved_name(scanner, name);
  if (take(lexer, '?'))
    return skip_layout(lexer, false) && is_one_of(":,]", lexer->lookahead);
  return is_one_of(":,", lexer->lookahead);
}

static bool declares_global(TSLexer *lexer) {
  static const char *const words[] = {
    "as",
    "assert",
    "asserts",
    "await",
    "constructor",
    "defer",
    "from",
    "get",
    "global",
    "implements",
    "interface",
    "intrinsic",
    "is",
    "let",
    "module",
    "namespace",
    "of",
    "package",
    "require",
    "satisfies",
    "set",
    "source",
    "type",
    "using",
    "yield",
  };
  if (!skip_layout(lexer, false)) return false;
  if (lexer->lookahead == '{') return true;
  char word[16];
  bool escaped;
  if (!next_name(lexer, word, &escaped)) return false;
  return !strcmp(word, "export") ||
    !(reserved_word(word) ||
      listed(word, words, LENGTH(words)) ||
      member_modifier(word) ||
      listed(word, type_operators, LENGTH(type_operators)) ||
      listed(word, predefined_types, LENGTH(predefined_types)));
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
  if (!strcmp(keyword, "global")) return declares_global(lexer);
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
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  if (next == '{') return !newline;
  if (next < 0 || !next_name(lexer, word, &escaped) || reserved_word(word))
    return false;
  if (statement || await || strcmp(word, "of")) return !newline;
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

static inline bool declaration_modifier(const char *word) {
  return !strcmp(word, "static") ||
    listed(word, declaration_modifiers, LENGTH(declaration_modifiers));
}

static inline bool word_operator(const char *word) {
  static const char *const operators[] =
    {"as", "in", "instanceof", "satisfies"};
  return listed(word, operators, LENGTH(operators));
}

static bool skip_declaration_modifiers(TSLexer *lexer, char word[16]) {
  bool escaped;
  while (declaration_modifier(word) || !strcmp(word, "declare"))
    if (
      !skip_layout(lexer, strcmp(word, "static")) ||
      !next_name(lexer, word, &escaped)
    )
      return false;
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

static enum AmbientScope
ambient_scope(TSLexer *lexer, char word[16], bool exported) {
  static const char *const operands[] =
    {"await", "const", "interface", "let", "using", "var"};
  bool escaped;
  while (
    skip_declaration_modifiers(lexer, word) &&
    (!strcmp(word, "export") || !strcmp(word, "default"))
  ) {
    exported = true;
    if (!skip_layout(lexer, true) || !next_name(lexer, word, &escaped)) break;
  }
  if (!strcmp(word, "class")) return exported ? NOT_AMBIENT : AMBIENT_CLASS;
  return listed(word, operands, LENGTH(operands)) ? AMBIENT_OPERANDS
                                                  : NOT_AMBIENT;
}

static enum Token declare_start(TSLexer *lexer, char word[16]) {
  if (!skip_layout(lexer, true)) return EXPRESSION_START;
  bool escaped;
  if (!next_name(lexer, word, &escaped)) {
    bool standalone = is_one_of("@{'\"~#", lexer->lookahead);
    take(lexer, '.');
    return standalone || is_ascii_digit(lexer->lookahead)
      ? STANDALONE_DECLARE_START
      : EXPRESSION_START;
  }
  if (word_operator(word)) return EXPRESSION_START;
  bool declaration = !strcmp(word, "type") ||
    (skip_declaration_modifiers(lexer, word) &&
      modified_declaration(lexer, word));
  return declaration ? TOKEN_COUNT : STANDALONE_DECLARE_START;
}

static enum Token declaration_start(TSLexer *lexer, const char *modifier) {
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
  if (async && !strcmp(word, "function")) return ASYNC_DECLARATION_START;
  if (!is_static && declaration_modifier(word))
    return async && arrow_ahead(lexer, true) ? EXPRESSION_START
                                             : DECLARATION_MODIFIER_START;
  if (is_static && !skip_declaration_modifiers(lexer, word))
    return EXPRESSION_START;
  bool declaration = !strcmp(word, "declare")
    ? declare_start(lexer, word) == TOKEN_COUNT
    : modified_declaration(lexer, word);
  return declaration ? DECLARATION_MODIFIER_START : EXPRESSION_START;
}

typedef struct {
  unsigned depth;
  char closers[256];
  bool ambiguous_slash;
} Brackets;

static bool push_bracket(Brackets *brackets, char closer) {
  if (brackets->depth == sizeof(brackets->closers)) return false;
  brackets->closers[brackets->depth++] = closer;
  return true;
}

static void skip_number(TSLexer *lexer) {
  bool hexadecimal = take(lexer, '0') && is_one_of("xX", lexer->lookahead);
  int32_t last = 0;
  while (
    identifier_kind((uint32_t)lexer->lookahead) ||
    lexer->lookahead == '.' ||
    (!hexadecimal && is_one_of("eE", last) && is_one_of("+-", lexer->lookahead))
  ) {
    last = lexer->lookahead;
    advance(lexer);
  }
}

static bool skip_string(TSLexer *lexer, int32_t quote) {
  while (!at_eof(lexer) && !is_one_of("\n\r", lexer->lookahead)) {
    if (take(lexer, quote)) return true;
    if (take(lexer, '\\') && take(lexer, '\r')) take(lexer, '\n');
    else advance(lexer);
  }
  return false;
}

static bool skip_regexp(TSLexer *lexer) {
  bool in_class = false;
  while (!at_eof(lexer) && !line_end(lexer->lookahead)) {
    int32_t c = lexer->lookahead;
    advance(lexer);
    if (c == '/' && !in_class) return true;
    if (c == '\\') advance(lexer);
    else if (c == '[') in_class = true;
    else if (c == ']') in_class = false;
  }
  return false;
}

static bool skip_template(TSLexer *lexer, Brackets *brackets) {
  while (!at_eof(lexer)) {
    if (take(lexer, '`')) return true;
    if (take(lexer, '$')) {
      if (take(lexer, '{')) return push_bracket(brackets, '`');
    } else {
      take(lexer, '\\');
      advance(lexer);
    }
  }
  return false;
}

static bool precedes_type(const char *word) {
  static const char *const words[] = {"as", "extends", "is", "satisfies"};
  return listed(word, words, LENGTH(words)) ||
    listed(word, type_operators, LENGTH(type_operators));
}

static bool skip_brackets(
  TSLexer *lexer,
  Brackets *brackets,
  unsigned depth,
  bool stop_at_comma
) {
  static const char *const headers[] = {"if", "while", "for", "with"};
  static const char *const values[] =
    {"this", "super", "null", "true", "false"};
  static const char *const operators[] =
    {"await", "from", "implements", "of", "yield"};
  enum { OPERATOR, OPERAND, HEADER, UNKNOWN } last = OPERATOR;
  char word[16];
  int32_t c = 0;
  bool member = false, angle = false, asserted = false;
  while (brackets->depth > depth) {
    bool newline = false, escaped, after_dot = member;
    int32_t before = c;
    member = false;
    c = next_significant(lexer, &newline);
    if (c == NEXT_EOF) return false;
    if (c == NEXT_OPERATOR) {
      // Without parentheses, the word is a type.
      if (last == HEADER) last = OPERAND;
      // A statement can end in front of the line break.
      if (newline && last == OPERAND) last = UNKNOWN;
      brackets->ambiguous_slash = last == UNKNOWN;
      if (last == UNKNOWN || (last != OPERAND && !skip_regexp(lexer)))
        return false;
      last = last == OPERAND ? OPERATOR : OPERAND;
      continue;
    }
    if (identifier_candidate(c)) {
      bool type = identifier_candidate(before) ? precedes_type(word)
                                               : is_one_of("|&:>?!", before);
      bool loop = last == HEADER && !strcmp(word, "for");
      bool import = identifier_candidate(before) && !strcmp(word, "import");
      if (!next_name(lexer, word, &escaped)) return false;
      asserted |=
        last != OPERATOR && (!strcmp(word, "as") || !strcmp(word, "satisfies"));
      if (after_dot) last = OPERAND;
      else if (
        listed(word, headers, LENGTH(headers)) ||
        (loop && !strcmp(word, "await"))
      )
        last = HEADER;
      else if (import || listed(word, operators, LENGTH(operators)))
        last = UNKNOWN;
      else if (!reserved_word(word) || listed(word, values, LENGTH(values)))
        last = OPERAND;
      else last = type ? UNKNOWN : OPERATOR;
      continue;
    }
    if (is_ascii_digit(c)) {
      skip_number(lexer);
      last = OPERAND;
      continue;
    }
    if (stop_at_comma && c == ',' && brackets->depth == depth + 1 && !angle)
      return true;
    advance(lexer);
    angle |= c == '<';
    bool template = c == '`';
    if (is_one_of(")]}", c)) {
      char closer = brackets->closers[--brackets->depth];
      template = closer == '`';
      if (c != (template ? '}' : is_one_of("(?", closer) ? ')' : closer))
        return false;
      last = closer == '('        ? OPERATOR
        : is_one_of("}?", closer) ? UNKNOWN
                                  : OPERAND;
    }
    if (template) {
      unsigned outer = brackets->depth;
      if (!skip_template(lexer, brackets)) return false;
      last = brackets->depth == outer ? OPERAND : OPERATOR;
    } else if (is_one_of("([{", c)) {
      char closer = (char)(c + 2);
      // A type can end in front of parentheses on the next line.
      if (c == '(') closer = last != HEADER ? ')' : newline ? '?' : '(';
      if (!push_bracket(brackets, closer)) return false;
      last = OPERATOR;
    } else if (is_one_of("'\"", c)) {
      if (!skip_string(lexer, c)) return false;
      last = OPERAND;
    } else if (is_one_of(".#", c)) {
      member = c == '#' || !take(lexer, '.');
      if (!member) take(lexer, '.');
      last = OPERATOR;
    } else if (!is_one_of(")]}", c)) {
      bool postfix = c == '!' || (is_one_of("+-", c) && take(lexer, c));
      // The type of an assertion can end with `?` or `*`.
      bool ends = c == '>' ? before != '=' : asserted && is_one_of("?*", c);
      if (newline || !postfix) last = ends ? UNKNOWN : OPERATOR;
    }
  }
  return true;
}

enum ArrowHead {
  NO_ARROW_HEAD,
  // A typed arrow function whose body does not end in front of the colon.
  EXPRESSION_HEAD,
  POSSIBLE_ARROW_HEAD,
  ARROW_HEAD,
  // The first tokens rule out an expression.
  DEFINITE_ARROW_HEAD
};

// Read up to the first annotation or the closing parenthesis.
static enum ArrowHead scan_parameters(
  const ScannerState *scanner,
  TSLexer *lexer,
  Brackets *brackets,
  bool generic,
  bool *definite
) {
  enum { BINDING, KEY, SEPARATOR } expected = BINDING;
  bool first = !generic;
  if (!skip_layout(lexer, false)) return NO_ARROW_HEAD;
  *definite = first && is_one_of(").", lexer->lookahead);
  bool first_name = first && !is_one_of("[{", lexer->lookahead);
  while (brackets->depth) {
    bool newline = false;
    int32_t c = next_significant(lexer, &newline);
    if (c == NEXT_EOF) return POSSIBLE_ARROW_HEAD;
    bool parameter = brackets->depth == 1;
    bool leading = first;
    first = false;
    char closer = brackets->closers[brackets->depth - 1];
    if (expected == SEPARATOR || c == closer || (c == ',' && closer == ']')) {
      advance(lexer);
      if (c == closer) {
        brackets->depth--;
        expected = SEPARATOR;
      } else if (c == ',') {
        expected = closer == '}' ? KEY : BINDING;
        if (parameter) first_name = false;
      } else if (c == '=') {
        if (is_one_of("=>", lexer->lookahead)) return NO_ARROW_HEAD;
        if (!skip_brackets(lexer, brackets, brackets->depth - 1, true))
          return POSSIBLE_ARROW_HEAD;
      } else {
        *definite |= first_name;
        return parameter &&
            (c == ':' ||
              (c == '?' &&
                skip_layout(lexer, false) &&
                is_one_of("),:=", lexer->lookahead)))
          ? ARROW_HEAD
          : NO_ARROW_HEAD;
      }
      continue;
    }
    bool key = expected == KEY;
    expected = SEPARATOR;
    if (identifier_candidate(c)) {
      char word[16];
      bool escaped;
      if (!next_name(lexer, word, &escaped) || !skip_layout(lexer, false))
        return NO_ARROW_HEAD;
      if (key && take(lexer, ':')) {
        expected = BINDING;
        continue;
      }
      if (leading && !contextual_name_allowed(scanner, word))
        return NO_ARROW_HEAD;
      static const char *const modifiers[] = {"default", "export", "in"};
      if (
        parameter &&
        (member_modifier(word) || listed(word, modifiers, LENGTH(modifiers))) &&
        (identifier_candidate(lexer->lookahead) ||
          is_one_of("[{@.", lexer->lookahead))
      ) {
        if (is_one_of("@.", lexer->lookahead)) return POSSIBLE_ARROW_HEAD;
        // The word is an object in front of a subscript.
        if (leading && lexer->lookahead == '[') return NO_ARROW_HEAD;
        *definite |= leading && strcmp(word, "async");
        expected = BINDING;
        continue;
      }
      if (
        reserved_word(word) &&
        (!parameter || strcmp(word, "this") || lexer->lookahead == '=')
      )
        return NO_ARROW_HEAD;
      continue;
    }
    advance(lexer);
    if (c == '.' && take(lexer, '.')) {
      if (!take(lexer, '.')) return NO_ARROW_HEAD;
      expected = closer == '}' ? KEY : BINDING;
      continue;
    }
    if (c == '[' || (c == '{' && !key)) {
      if (!push_bracket(brackets, (char)(c + 2))) return POSSIBLE_ARROW_HEAD;
      if (!key) {
        expected = c == '{' ? KEY : BINDING;
        continue;
      }
      if (!skip_brackets(lexer, brackets, brackets->depth - 1, false))
        return POSSIBLE_ARROW_HEAD;
    } else if (!key)
      return c == '@' && parameter ? POSSIBLE_ARROW_HEAD : NO_ARROW_HEAD;
    else if (is_one_of("'\"", c)) {
      if (!skip_string(lexer, c)) return NO_ARROW_HEAD;
    } else if (c == '#') {
      char word[16];
      bool escaped;
      if (!next_name(lexer, word, &escaped)) return NO_ARROW_HEAD;
    } else if (is_ascii_digit(c) || c == '.') skip_number(lexer);
    else return NO_ARROW_HEAD;
    if (!skip_layout(lexer, false) || !take(lexer, ':')) return NO_ARROW_HEAD;
    expected = BINDING;
  }
  return ARROW_HEAD;
}

enum { GENERIC_HEAD = 1, ASYNC_HEAD = 2, BRANCH_HEAD = 4 };

static enum ArrowHead
arrow_head(const ScannerState *scanner, TSLexer *lexer, unsigned context);

static enum ArrowHead generic_arrow_head(
  const ScannerState *scanner,
  TSLexer *lexer,
  unsigned context,
  uint32_t *unclosed
);

static bool unclosed_type_list(TSLexer *lexer) {
  Brackets brackets = {0};
  uint32_t angles = 1;
  while (angles) {
    bool newline = false;
    int32_t c = next_significant(lexer, &newline);
    if (c == NEXT_EOF || (!brackets.depth && is_one_of(")]};", c))) return true;
    if (c == NEXT_OPERATOR) return false;
    advance(lexer);
    bool template = c == '`';
    if (is_one_of("([{", c)) {
      if (!push_bracket(&brackets, c == '(' ? ')' : (char)(c + 2)))
        return false;
    } else if (is_one_of(")]}", c)) {
      char closer = brackets.closers[--brackets.depth];
      template = closer == '`';
      if (c != (template ? '}' : closer)) return false;
    } else if (is_one_of("'\"", c)) {
      if (!skip_string(lexer, c)) return false;
    } else if (c == '=') take(lexer, '>');
    else if (!brackets.depth && c == '<') angles++;
    else if (!brackets.depth && c == '>') angles--;
    if (template && !skip_template(lexer, &brackets)) return false;
  }
  return false;
}

static enum ArrowHead async_arrow_head(
  const ScannerState *scanner,
  TSLexer *lexer,
  unsigned context
) {
  context |= ASYNC_HEAD;
  if (take(lexer, '<'))
    return generic_arrow_head(scanner, lexer, context, NULL);
  return take(lexer, '(') ? arrow_head(scanner, lexer, context)
                          : POSSIBLE_ARROW_HEAD;
}

static unsigned head_context(const bool *valid) {
  return valid[DEFINITE_PARAMETER_OPEN] ? BRANCH_HEAD : 0;
}

static bool default_declares(TSLexer *lexer, const char *word, bool escaped) {
  return !strcmp(word, "function") ||
    !strcmp(word, "class") ||
    !strcmp(word, "interface") ||
    (!strcmp(word, "abstract") && next_word(lexer, "class", true)) ||
    (!escaped && !strcmp(word, "async") && next_word(lexer, "function", true));
}

static bool default_modifies(TSLexer *lexer) {
  char word[16];
  bool escaped;
  return skip_layout(lexer, false) &&
    next_name(lexer, word, &escaped) &&
    default_declares(lexer, word, escaped);
}

static bool export_modifies(TSLexer *lexer, const char *name) {
  if (!strcmp(name, "default"))
    return skip_layout(lexer, false) &&
      (lexer->lookahead == '@' || default_modifies(lexer));
  if (strcmp(name, "type")) return strcmp(name, "as");
  if (!skip_layout(lexer, false)) return false;
  int32_t c = lexer->lookahead;
  char word[16];
  bool escaped;
  return identifier_candidate(c)
    ? next_name(lexer, word, &escaped) && strcmp(word, "as")
    : is_ascii_digit(c) || is_one_of("[@#.'\"", c);
}

static bool exportable_name(TSLexer *lexer) {
  char name[16];
  bool escaped;
  return next_name(lexer, name, &escaped) && export_modifies(lexer, name);
}

static bool parameter_modifier_follows(TSLexer *lexer) {
  if (!skip_layout(lexer, false)) return false;
  if (take(lexer, '.')) return lexer->lookahead == '.';
  return is_one_of("[{", lexer->lookahead) ||
    identifier_candidate(lexer->lookahead);
}

static bool modifier_follows(TSLexer *lexer, bool export) {
  int32_t c = lexer->lookahead;
  if (identifier_candidate(c)) return !export || exportable_name(lexer);
  if (c == '.') {
    advance(lexer);
    return is_ascii_digit(lexer->lookahead) || lexer->lookahead == '.';
  }
  return is_ascii_digit(c) || is_one_of(export ? "[#@'\"" : "[{*#'\"", c);
}

static inline bool member_name_start(int32_t c) {
  return identifier_candidate(c) || is_ascii_digit(c) || is_one_of("['\"", c);
}

static inline bool member_name_ahead(TSLexer *lexer, int32_t next) {
  return member_name_start(next) ||
    next == '#' ||
    (next == '.' && take(lexer, '.') && is_ascii_digit(lexer->lookahead));
}

static bool marked_declare(TSLexer *lexer, bool same_line) {
  return skip_layout(lexer, false) &&
    (take(lexer, '?') || (same_line && take(lexer, '!'))) &&
    skip_layout(lexer, true) &&
    (lexer->lookahead == '*' || member_name_ahead(lexer, lexer->lookahead));
}

static bool type_parameter_follows(TSLexer *lexer) {
  return skip_layout(lexer, false) &&
    identifier_candidate(lexer->lookahead) &&
    !next_word(lexer, "extends", false);
}

static bool scan_modifier(
  TSLexer *lexer,
  const bool *valid,
  const char *text,
  enum Token *start
) {
  if (valid[ASSERTS_START] && !strcmp(text, "asserts")) {
    if (skip_layout(lexer, true) && identifier_candidate(lexer->lookahead))
      *start = ASSERTS_START;
    return true;
  }
  bool is_default = !strcmp(text, "default");
  bool is_const = !strcmp(text, "const");
  if (!is_default && !is_const && !member_modifier(text)) return false;
  if (valid[PARAMETER_MODIFIER_START] && !is_default && !is_const) {
    if (parameter_modifier_follows(lexer)) *start = PARAMETER_MODIFIER_START;
    return true;
  }
  bool is_export = !strcmp(text, "export");
  bool readonly = !strcmp(text, "readonly");
  if (valid[BINDING_MODIFIER_START] && !is_default) {
    if (type_parameter_follows(lexer))
      *start = readonly ? READONLY_START
        : (is_const || !strcmp(text, "in")) && !valid[REQUIRED_TYPE_NAME]
        ? BINDING_MODIFIER_START
        : TYPE_PARAMETER_MODIFIER_START;
    return true;
  }
  enum Token marker = readonly ? READONLY_START : MODIFIER_START;
  bool modifies = readonly ? !valid[MAPPED_TYPE_START] || valid[MODIFIER_START]
                           : strcmp(text, "static") && strcmp(text, "async");
  if (valid[marker] && modifies) {
    bool reached = skip_layout(lexer, !is_default && !is_export);
    if (
      reached &&
      (is_default ? lexer->lookahead == '@' || default_modifies(lexer)
                  : modifier_follows(lexer, is_export))
    )
      *start = marker;
    else if (
      valid[STANDALONE_DECLARE_START] &&
      !strcmp(text, "declare") &&
      marked_declare(lexer, reached)
    )
      *start = STANDALONE_DECLARE_START;
    return true;
  }
  return false;
}

static bool scan_type_member_modifier(
  TSLexer *lexer,
  const bool *valid,
  const char *text,
  bool escaped
) {
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  bool is_const = !strcmp(text, "const");
  bool is_default = !strcmp(text, "default");
  bool is_export = !strcmp(text, "export");
  bool is_static = !strcmp(text, "static");
  bool modifies = is_const || is_default
    ? identifier_candidate(next) || (is_default && next == '@')
    : (!newline || is_export || is_static) &&
      (next == (is_export ? '@' : '*') || member_name_ahead(lexer, next));
  char name[16];
  bool name_escaped;
  if (modifies && next_name(lexer, name, &name_escaped)) {
    if (is_const) modifies = !strcmp(name, "enum");
    else if (is_default) modifies = default_declares(lexer, name, name_escaped);
    else if (is_export) modifies = export_modifies(lexer, name);
  }
  if (
    modifies &&
    emit(
      lexer,
      valid,
      is_static ? STATIC_MODIFIER_START : TYPE_MEMBER_MODIFIER_START
    )
  )
    return !escaped;
  return escaped &&
    emit(
      lexer,
      valid,
      reserved_word(text) ? ESCAPED_RESERVED_IDENTIFIER_START
                          : ESCAPED_IDENTIFIER_START
    );
}

static bool reject_word(TSLexer *lexer) {
  lexer->result_symbol = ERROR_SENTINEL;
  return true;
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
  if (take(lexer, '+') || take(lexer, '-'))
    return next_word(lexer, "readonly", false);
  char word[16];
  bool escaped;
  if (lexer->lookahead != '[') {
    if (
      !next_name(lexer, word, &escaped) ||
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
  scanner->function_mode = (unsigned char)mode;
  return true;
}

static inline bool continuation(
  const ScannerState *scanner,
  const bool *valid,
  const NextToken *next
) {
  if (
    valid[PRIVATE_IDENTIFIER] &&
    (next->word ||
      is_ascii_digit(next->first) ||
      is_one_of("#'\"", next->first) ||
      spells(next, ".0"))
  )
    return true;
  if (next->word) {
    if (spells(next, "from")) return valid[FROM];
    if (next->escaped) return false;
    if (spells(next, "with")) return valid[WITH];
    if (spells(next, "is")) return valid[IS];
    if (spells(next, "new")) return valid[NEW];
    return (spells(next, "in") || spells(next, "instanceof")) &&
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
    {"`", TEMPLATE},
    {"*", STAR},
    {"/", DIVIDE},
    {"+", PLUS},
    {"-", MINUS},
    {"/=", DIVIDE_ASSIGN},
    {"=>", ARROW},
  };
  for (size_t i = 0; i < LENGTH(contextual); i++) {
    if (spells(next, contextual[i].text))
      return valid[contextual[i].symbol] ||
        (next->first == '{' &&
          entered_mode(scanner, valid, OPEN_ASYNC_TO_ASYNC) <
            FUNCTION_MODE_COUNT);
  }
  return spells(next, "?.") ||
    listed(next->text, punctuators, LENGTH(punctuators));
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

static inline void cover_token(TSLexer *lexer) {
  char text[16] = {0};
  bool escaped;
  if (!next_name(lexer, text, &escaped)) read_punctuation(lexer, text, true);
}

// Track the first adjacent comment so edits invalidate the preceding token.
static inline void cover_comment_end(ScannerState *scanner, TSLexer *lexer) {
  bool covered = scanner->comment_covered;
  bool layout = whitespace(lexer->lookahead);
  bool slash = take(lexer, '/');
  bool comment = slash && is_one_of("/*", lexer->lookahead);
  scanner->comment_covered = comment;
  scanner->no_end &= layout || comment;
  if (comment && covered) return;
  while (comment) {
    bool newline = false;
    if (!comment_tail(lexer, &newline, false)) return;
    slash = take(lexer, '/');
    comment = slash && is_one_of("/*", lexer->lookahead);
  }
  if (slash) return;
  while (whitespace(lexer->lookahead)) advance(lexer);
  if (!take(lexer, '/')) cover_token(lexer);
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

static inline bool allows_layout(TSLexer *lexer, const bool *valid) {
  int32_t c = lexer->lookahead;
  return !valid[DECIMAL_RUN] ||
    identifier_candidate(c) ||
    c == '#' ||
    c == '/' ||
    whitespace(c);
}

static bool single_operator(TSLexer *lexer) {
  int32_t c = lexer->lookahead;
  advance(lexer);
  int32_t next = lexer->lookahead;
  switch (c) {
    case '?':
      return next != '?' &&
        (!take(lexer, '.') || is_ascii_digit(lexer->lookahead));
    case '=':
      return next != '=' && next != '>';
    case '!':
      return next != '=';
    default:
      return next != c && next != '=';
  }
}

static bool continues_function_head(TSLexer *lexer) {
  if (!skip_layout(lexer, false)) return false;
  if (is_one_of(",:", lexer->lookahead)) return true;
  if (is_one_of("?=", lexer->lookahead)) return single_operator(lexer);
  return take(lexer, ')') && arrow_ahead(lexer, false);
}

static inline bool quoted_constructor(TSLexer *lexer, int32_t quote) {
  const char *name = "constructor";
  while (!at_eof(lexer) && lexer->lookahead != quote) {
    uint32_t c = (uint32_t)lexer->lookahead;
    advance(lexer);
    if (c == '\\') {
      if (at_eof(lexer)) return false;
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

enum TypePosition { TYPE_ELEMENT, PARENTHESIZED };

static bool starts_type(TSLexer *lexer, enum TypePosition position) {
  while (skip_layout(lexer, false)) {
    int32_t first = lexer->lookahead;
    if (identifier_candidate(first)) {
      char word[16];
      bool escaped;
      if (!next_name(lexer, word, &escaped)) return false;
      return !strcmp(word, "function") ||
        !reserved_type_reference(word) ||
        (position != TYPE_ELEMENT && reserved_modifier(word));
    }
    if (is_one_of("?!<|&*", first)) return single_operator(lexer);
    advance(lexer);
    switch (first) {
      case '(':
        position = PARENTHESIZED;
        continue;
      case ')':
      case '@':
      case '#':
        return position != TYPE_ELEMENT;
      case '-':
        return skip_layout(lexer, false) && number_ahead(lexer);
      case '.':
        return lexer->lookahead == '.' || is_ascii_digit(lexer->lookahead);
      default:
        return is_ascii_digit(first) || is_one_of("[{'\"`", first);
    }
  }
  return false;
}

static bool starts_function_type(const ScannerState *scanner, TSLexer *lexer) {
  if (!skip_layout(lexer, false)) return false;
  if (lexer->lookahead == ')') return true;
  while (!is_one_of("[{", lexer->lookahead)) {
    char word[16];
    bool escaped, newline = false;
    if (take(lexer, '.')) return lexer->lookahead == '.';
    if (!next_name(lexer, word, &escaped)) return false;
    if (
      !identifier_candidate(next_significant(lexer, &newline)) &&
      !is_one_of("[{.", lexer->lookahead)
    )
      return (!reserved_word(word) || !strcmp(word, "this")) &&
        continues_function_head(lexer);
    if (!member_modifier(word) || (newline && !strcmp(word, "readonly")))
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
    if (take(lexer, '.') || take(lexer, ',')) continue;
    if (!take(lexer, '<')) break;
    count++;
  }
  uint32_t brackets = 0;
  while (count) {
    if (!skip_layout(lexer, false)) return 0;
    int32_t c = lexer->lookahead;
    if (at_eof(lexer) || is_one_of(";}", c)) return count;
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
  uint32_t *unclosed = fallback == LESS_THAN && valid[LESS_THAN]
    ? &scanner->unclosed_angles
    : NULL;
  if (unclosed && valid[ARROW_ANGLE]) {
    enum ArrowHead head =
      generic_arrow_head(scanner, lexer, head_context(valid), unclosed);
    return emit(
      lexer,
      valid,
      head == EXPRESSION_HEAD        ? ASSERTION_ANGLE
        : head > POSSIBLE_ARROW_HEAD ? ARROW_ANGLE
                                     : LESS_THAN
    );
  }
  // Both parse paths must depend on the same lookahead.
  if (
    (valid[committed] || (valid[LESS_THAN] && !scanner->types.depth)) &&
    matches_lookahead(scanner, lexer, TYPE_ARGUMENTS, unclosed) &&
    emit(lexer, valid, committed)
  )
    return true;
  return emit(lexer, valid, fallback);
}

static bool tuple_label(TSLexer *lexer, const NextToken *next) {
  if (next->first == '.') {
    if (!take(lexer, '.') || !take(lexer, '.') || !skip_layout(lexer, false))
      return false;
    take(lexer, '#');
    char name[16];
    bool escaped;
    if (!next_name(lexer, name, &escaped)) return false;
  } else if (!next->word) return false;
  return skip_layout(lexer, false) &&
    (!take(lexer, '?') || skip_layout(lexer, false)) &&
    lexer->lookahead == ':';
}

static bool const_type_name(TSLexer *lexer, bool type_parameters) {
  bool newline = false;
  int32_t next = next_significant(lexer, &newline);
  if (take(lexer, '.')) return !is_ascii_digit(lexer->lookahead);
  if (is_one_of("|&", next)) {
    advance(lexer);
    return lexer->lookahead != next;
  }
  if (type_parameters && identifier_candidate(next)) return true;
  if (next < 0 || newline) return false;
  if (take(lexer, '?')) return !starts_type(lexer, TYPE_ELEMENT);
  if (is_one_of("!<", next)) {
    advance(lexer);
    return lexer->lookahead != '=';
  }
  return next == '[' || next_word(lexer, "extends", true);
}

static bool shift_follows_query(TSLexer *lexer) {
  bool first = true, newline = false;
  do {
    char word[16];
    bool private_name = take(lexer, '#'), escaped;
    if (!next_name(lexer, word, &escaped)) return false;
    if (first && !private_name && !escaped && !strcmp(word, "import"))
      return false;
    first = newline = false;
    next_significant(lexer, &newline);
  } while (take(lexer, '.') && skip_layout(lexer, false));
  return !newline && take(lexer, '<') && lexer->lookahead == '<';
}

static bool starts_constraint_expression(
  const ScannerState *scanner,
  TSLexer *lexer,
  const NextToken *next
) {
  static const char *const words[] = {"class", "delete", "super"};
  if (keyword(next, "await"))
    return active_keyword(scanner, "await") ||
      (operand_decides(scanner) && ambient_operand(scanner, lexer));
  if (next->word)
    return !next->escaped && listed(next->text, words, LENGTH(words));
  if (spells(next, "-"))
    return !skip_layout(lexer, false) || !number_ahead(lexer);
  return is_one_of("+-~/#@", next->first);
}

static bool continues_type(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  int32_t first = next->first, second = lexer->lookahead;
  bool newline = next->newline;
  if (next->escaped) return false;
  if (spells(next, "extends")) return !newline && valid[CONDITIONAL_EXTENDS];
  if (spells(next, "is")) return valid[IS] || (!newline && valid[SAME_LINE_IS]);
  if (spells(next, "new")) return valid[NEW];
  if (first == '|' || first == '&') return second != first && second != '=';
  if (first == '.') return !is_ascii_digit(second);
  if (newline) return false;
  switch (first) {
    case '[':
      return valid[SAME_LINE_BRACKET];
    case '<':
      return valid[ATTACHED_ANGLE] &&
        second != '=' &&
        !(second == '<' && scanner->query_shift);
    case '!':
      return valid[NON_NULL] && second != '=';
    case '?':
      return spells(next, "?") &&
        valid[TYPE_QUESTION_START] &&
        !starts_type(lexer, TYPE_ELEMENT);
    default:
      return false;
  }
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

static bool spaces(TSLexer *lexer) {
  while (whitespace(lexer->lookahead)) {
    if (line_end(lexer->lookahead)) return false;
    advance(lexer);
  }
  if (at_eof(lexer) || is_one_of("/}", lexer->lookahead)) return false;
  lexer->mark_end(lexer);
  return true;
}

static inline bool read_next(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  NextToken *next
) {
  int32_t first = next->first;
  next->word = identifier_candidate(first);
  if (next->word) {
    if (!read_identifier(lexer, next->text, &next->escaped, &next->has_escape))
      return false;
  } else if (first == '/') {
    next->text[0] = '/';
    if (lexer->lookahead == '=') next->text[1] = '=';
  } else if (!next->eof) {
    read_punctuation(
      lexer,
      next->text,
      next->newline && (valid[ASI] || valid[LINE_BREAK_ASI] || valid[END])
    );
  }
  next->angle = !spells(next, "<") || lexer->lookahead == '=' ? TOKEN_COUNT
    : lexer->lookahead == '<' ? DOUBLE_ANGLE_START
                              : LESS_THAN;
  next->breaks = next->newline && !continuation(scanner, valid, next);
  next->operand = valid[RESTRICTED_OPERAND] &&
    !next->eof &&
    (next->word
        ? !spells(next, "in") && !spells(next, "instanceof")
        : is_ascii_digit(first) || is_one_of("([{#!~*/+-'\"`.<@", first));
  next->separates = valid[ITERATION_SEPARATOR] &&
    (keyword(next, "in") || (keyword(next, "of") && !arrow_ahead(lexer, true)));
  return true;
}

enum Outcome { UNDECIDED, MATCHED, FAILED };

static inline enum Outcome decide(bool matched) {
  return matched ? MATCHED : FAILED;
}

static inline bool
leave_scope(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  for (unsigned outer = 0; outer <= MODULE_CONTEXT; outer++) {
    if (emit(lexer, valid, RESTORE_ASYNC + outer)) {
      scanner->function_mode = (unsigned char)outer;
      return true;
    }
  }
  if (
    scanner->ambient &&
    scanner->function_mode == MODULE_CONTEXT &&
    emit(lexer, valid, AMBIENT_END)
  ) {
    scanner->ambient = NOT_AMBIENT;
    return true;
  }
  return false;
}

static inline bool scan_source_start(TSLexer *lexer) {
  lexer->result_symbol = SOURCE_START;
  if (take(lexer, '#') && take(lexer, '!')) {
    lexer->mark_end(lexer);
    lexer->result_symbol = HASHBANG_START;
  }
  return true;
}

static inline enum Outcome scan_word_part(TSLexer *lexer, const bool *valid) {
  static const struct {
    enum Token token;
    int32_t character;
  } markers[] = {
    {NUMERIC_SEPARATOR, '_'},
    {EXPONENT_LOWER, 'e'},
    {EXPONENT_UPPER, 'E'},
    {BIGINT_SUFFIX, 'n'},
  };
  int32_t first = lexer->lookahead;
  if (valid[HEX_RUN]) return decide(scan_digit_run(lexer, HEX_RUN, 16));
  if (valid[OCTAL_RUN]) return decide(scan_digit_run(lexer, OCTAL_RUN, 8));
  if (valid[BINARY_RUN]) return decide(scan_digit_run(lexer, BINARY_RUN, 2));
  if (valid[DECIMAL_RUN] && is_ascii_digit(first))
    return decide(scan_digit_run(lexer, DECIMAL_RUN, 10));
  for (size_t i = 0; i < LENGTH(markers); i++) {
    if (first == markers[i].character && emit(lexer, valid, markers[i].token)) {
      advance(lexer);
      lexer->mark_end(lexer);
      return MATCHED;
    }
  }
  if (emit(lexer, valid, RADIX_INTEGER_END)) return MATCHED;
  bool decimal = emit(lexer, valid, DECIMAL_INTEGER_END);
  if (!decimal && !emit(lexer, valid, WORD_BOUNDARY)) return UNDECIDED;
  return decide(
    !(decimal && first == '.') &&
    first != '\\' &&
    !is_ascii_digit(first) &&
    identifier_kind(lookahead_scalar(lexer)) != 2
  );
}

static inline bool
scan_comment_start(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  enum Token start =
    lexer->lookahead == '/' ? LINE_COMMENT_START : BLOCK_COMMENT_START;
  if (
    !valid[start] ||
    !comment_tail(lexer, &scanner->after_line_break, true) ||
    !allows_layout(lexer, valid)
  )
    return false;
  cover_comment_end(scanner, lexer);
  return emit(lexer, valid, start);
}

static inline bool
scan_whitespace(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  do {
    scanner->after_line_break |= line_end(lexer->lookahead);
    advance(lexer);
  } while (whitespace(lexer->lookahead));
  lexer->mark_end(lexer);
  if (!allows_layout(lexer, valid)) return false;
  scanner->no_end &= take(lexer, '/') && is_one_of("/*", lexer->lookahead);
  return emit(lexer, valid, WHITESPACE);
}

static inline bool scan_private_name(TSLexer *lexer, const bool *valid) {
  char text[16];
  bool escaped, has_escape = false;
  advance(lexer);
  if (!read_identifier(lexer, text, &escaped, &has_escape)) return false;
  if (has_escape) return emit(lexer, valid, ESCAPED_PRIVATE_START);
  lexer->mark_end(lexer);
  return emit(lexer, valid, PRIVATE_IDENTIFIER);
}

static inline bool scan_infer_end(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  if (!keyword(next, "extends")) return emit(lexer, valid, INFER_END);
  if (!next->layout) {
    lexer->mark_end(lexer);
    return emit(lexer, valid, INFER_EXTENDS);
  }
  if (
    (valid[CONDITIONAL_EXTENDS] || valid[SAME_LINE_BRACKET]) &&
    matches_lookahead(scanner, lexer, CONDITION, NULL)
  )
    return emit(lexer, valid, INFER_END);
  scanner->no_end = true;
  return emit(lexer, valid, NO_END);
}

static inline bool ends_operand(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  int32_t first = next->first;
  if (valid[TYPE_END] && valid[UNICODE_IDENTIFIER])
    return next->newline && first == '<';
  if (valid[TYPE_END]) return !continues_type(scanner, lexer, valid, next);
  return next->eof ||
    next->breaks ||
    is_one_of(",;)]}", first) ||
    (first == '{' && !next->operand) ||
    (first == ':' && !valid[LABEL_COLON]) ||
    spells(next, "with") ||
    (spells(next, "=>") && !valid[ARROW] && !valid[SAME_LINE_ARROW]);
}

static inline enum Outcome scan_end(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  int32_t first = next->first;
  if (next->separates && (next->newline || !next->operand))
    return decide(emit(lexer, valid, ITERATION_SEPARATOR));
  if (
    ends_operand(scanner, lexer, valid, next) &&
    (emit(lexer, valid, END) || emit(lexer, valid, TYPE_END))
  )
    return MATCHED;
  if (!next->layout && valid[TYPE_END] && first == '?')
    return decide(emit(lexer, valid, TYPE_QUESTION_START));
  bool continues = valid[DECLARATION_END]
    ? spells(next, "enum")
    : first == '=' || !valid[LINE_BREAK_ASI];
  if (next->newline && continues && emit(lexer, valid, LINE_BREAK))
    return MATCHED;
  if (
    valid[DECLARATION_END] &&
    (next->eof ||
      is_one_of(";}", first) ||
      (next->newline &&
        !is_one_of("[{#", first) &&
        (!next->word || reserved_word(next->text))))
  )
    return decide(emit(lexer, valid, DECLARATION_END));
  if (first != ';') {
    if (emit(lexer, valid, DO_SEMICOLON)) return MATCHED;
    if ((first == '}' || next->eof || next->breaks) && emit(lexer, valid, ASI))
      return MATCHED;
  }
  if (!next->layout) return UNDECIDED;
  scanner->no_end = true;
  return decide(emit(lexer, valid, NO_END));
}

static inline bool
import_clause(const ScannerState *scanner, const NextToken *next) {
  return next->word ? unreserved_name(scanner, next->text)
                    : is_one_of("*{", next->first);
}

static inline enum Outcome scan_module_part(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  int32_t first = next->first;
  if (valid[IMPORT_MODIFIER_START]) {
    bool type = spells(next, "type");
    if (type || keyword(next, "defer") || keyword(next, "source"))
      return decide(
        import_modifier(lexer, type)
          ? emit(lexer, valid, IMPORT_MODIFIER_START)
          : next->escaped && emit(lexer, valid, ESCAPED_IDENTIFIER_START)
      );
  }
  if (valid[DEFAULT_EXPRESSION_START] || valid[DEFAULT_DECLARATION_START])
    return decide(emit(
      lexer,
      valid,
      first == '@' ? DEFAULT_DECORATORS_START
        : next->word && default_declares(lexer, next->text, next->escaped)
        ? DEFAULT_DECLARATION_START
        : DEFAULT_EXPRESSION_START
    ));
  if (next->eof || is_one_of("'\"", first)) return UNDECIDED;
  if (emit(lexer, valid, MODULE_EXPRESSION_START)) return MATCHED;
  if (valid[PHASE_EXPRESSION_START] && !import_clause(scanner, next))
    return decide(emit(lexer, valid, PHASE_EXPRESSION_START));
  if (
    valid[DECORATED_IMPORT_EXPRESSION_START] &&
    !next->word &&
    !import_clause(scanner, next)
  )
    return decide(emit(lexer, valid, DECORATED_IMPORT_EXPRESSION_START));
  if (
    valid[IMPORT_EXPRESSION_START] &&
    (next->word ? !next->escaped && !import_clause(scanner, next)
                : first == '#')
  )
    return decide(emit(lexer, valid, IMPORT_EXPRESSION_START));
  return UNDECIDED;
}

static inline enum Outcome
scan_member_end(TSLexer *lexer, const bool *valid, const NextToken *next) {
  int32_t first = next->first;
  bool names = member_name_start(first) ||
    first == '#' ||
    (first == '.' && is_ascii_digit(lexer->lookahead));
  if (names && emit(lexer, valid, ACCESSOR_END)) return MATCHED;
  if (
    valid[DECORATOR_END] &&
    !next->eof &&
    !is_one_of("(`!<?", first) &&
    (first != '.' ||
      is_ascii_digit(lexer->lookahead) ||
      (take(lexer, '.') && lexer->lookahead == '.'))
  )
    return decide(emit(lexer, valid, DECORATOR_END));
  if (first == '[' && emit(lexer, valid, SUPER_DECORATOR_END)) return MATCHED;
  if (
    !is_one_of(";}+-", first) &&
    (next->eof || next->breaks) &&
    emit(lexer, valid, LINE_BREAK_ASI)
  )
    return MATCHED;
  return UNDECIDED;
}

static inline enum Token same_line_token(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  static const struct {
    const char *text;
    enum Token token;
  } operators[] = {
    {"++", POSTFIX_INCREMENT},
    {"--", POSTFIX_DECREMENT},
    {"as", AS_OPERATOR},
    {"satisfies", SATISFIES_OPERATOR},
    {"is", SAME_LINE_IS},
    {"with", EXPORT_WITH},
  };
  if (
    next->first == '[' &&
    valid[SAME_LINE_BRACKET] &&
    !valid[DECLARED_INDEX_BRACKET]
  )
    return SAME_LINE_BRACKET;
  if (spells(next, "=>") && valid[SAME_LINE_ARROW]) return SAME_LINE_ARROW;
  if (
    next->angle != TOKEN_COUNT &&
    valid[ATTACHED_ANGLE] &&
    !(next->angle == DOUBLE_ANGLE_START && scanner->query_shift)
  )
    return ATTACHED_ANGLE;
  if (spells(next, "!") && lexer->lookahead != '=' && valid[NON_NULL])
    return NON_NULL;
  if (
    keyword(next, "extends") &&
    valid[CONDITIONAL_EXTENDS] &&
    !valid[RESERVED_TYPE_IDENTIFIER]
  )
    return CONDITIONAL_EXTENDS;
  for (size_t i = 0; i < LENGTH(operators); i++)
    if (keyword(next, operators[i].text) && valid[operators[i].token])
      return operators[i].token;
  return TOKEN_COUNT;
}

static inline enum Outcome scan_line_start(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  if (
    spells(next, "?") &&
    (valid[TYPE_QUESTION_START] || valid[CONDITIONAL_START])
  ) {
    bool optional = !next->newline &&
      valid[TYPE_QUESTION_START] &&
      !starts_type(lexer, TYPE_ELEMENT);
    return decide(
      emit(lexer, valid, optional ? TYPE_QUESTION_START : CONDITIONAL_START)
    );
  }
  enum Token same_line = next->newline || scanner->line_start_is
    ? same_line_token(scanner, lexer, valid, next)
    : TOKEN_COUNT;
  if (next->newline) {
    if (same_line == ATTACHED_ANGLE && valid[next->angle])
      return decide(scan_angle(scanner, lexer, valid, next->angle));
    if (same_line == SAME_LINE_IS && emit(lexer, valid, END_LINE_BREAK)) {
      scanner->line_start_is = true;
      return MATCHED;
    }
    if (same_line != TOKEN_COUNT) return FAILED;
    if (emit(lexer, valid, END_LINE_BREAK)) return MATCHED;
  } else if (same_line == SAME_LINE_IS) {
    return FAILED;
  } else if (next->operand) {
    char word[16];
    bool declares = valid[STANDALONE_DECLARE_START] &&
      spells(next, "declare") &&
      declare_start(lexer, word) != EXPRESSION_START;
    return decide(emit(
      lexer,
      valid,
      declares ? STANDALONE_DECLARE_START : RESTRICTED_OPERAND
    ));
  }
  if (next->separates) return decide(emit(lexer, valid, ITERATION_SEPARATOR));
  return UNDECIDED;
}

static enum Token implements_start(TSLexer *lexer, const bool *valid) {
  if (!skip_layout(lexer, false)) return HERITAGE_END;
  if (take(lexer, '?'))
    return lexer->lookahead == '.' ? HERITAGE_EXPRESSION_START : HERITAGE_END;
  bool name = take(lexer, '.')
    ? !is_ascii_digit(lexer->lookahead)
    : lexer->lookahead == ',' || next_word(lexer, "extends", false);
  if (!name) return HERITAGE_END;
  return valid[HERITAGE_NAME_START] ? HERITAGE_NAME_START
                                    : HERITAGE_EXPRESSION_START;
}

static inline enum Outcome scan_declaration_head(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  int32_t first = next->first;
  const char *text = next->text;
  bool implements = spells(next, "implements");
  bool extends = spells(next, "extends");
  if (
    valid[CONTEXTUAL_NAME_START] &&
    !next->eof &&
    contextual_name_allowed(scanner, text)
  )
    return decide(emit(lexer, valid, CONTEXTUAL_NAME_START));
  if (valid[IMPLEMENTS_CLASS_NAME] && implements) {
    lexer->mark_end(lexer);
    bool clause =
      skip_layout(lexer, false) && identifier_candidate(lexer->lookahead);
    return decide(!clause && emit(lexer, valid, IMPLEMENTS_CLASS_NAME));
  }
  if (valid[HERITAGE_EXPRESSION_START] && implements)
    return decide(emit(lexer, valid, implements_start(lexer, valid)));
  if (
    valid[HERITAGE_NAME_START] &&
    next->word &&
    !active_keyword(scanner, text) &&
    !reserved_word(text)
  )
    return decide(emit(lexer, valid, HERITAGE_NAME_START));
  if (
    valid[HERITAGE_EXPRESSION_START] &&
    !next->eof &&
    !is_one_of("#,;}@", first) &&
    !extends
  )
    return decide(emit(
      lexer,
      valid,
      first != '{' || heritage_object(lexer) ? HERITAGE_EXPRESSION_START
                                             : HERITAGE_END
    ));
  if (
    (first == '{' || implements || extends) && emit(lexer, valid, HERITAGE_END)
  )
    return MATCHED;
  return UNDECIDED;
}

static inline enum Outcome scan_type_start(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  int32_t first = next->first;
  const char *text = next->text;
  if (
    valid[CONSTRAINT_EXPRESSION_START] &&
    starts_constraint_expression(scanner, lexer, next)
  )
    return decide(emit(lexer, valid, CONSTRAINT_EXPRESSION_START));
  if (valid[TUPLE_LABEL_START] && tuple_label(lexer, next))
    return decide(emit(lexer, valid, TUPLE_LABEL_START));
  if (
    (valid[TYPE_LIST_START] ||
      (valid[TYPE_ARGUMENT_START] &&
        !scanner->unclosed_angles &&
        !active_keyword(scanner, text))) &&
    !next->eof &&
    !is_one_of(">]),};#", first) &&
    !(first == '?' && text[1]) &&
    next->angle != DOUBLE_ANGLE_START
  )
    return decide(
      (first != '(' || starts_type(lexer, PARENTHESIZED)) &&
      (emit(lexer, valid, TYPE_LIST_START) ||
        emit(lexer, valid, TYPE_ARGUMENT_START))
    );
  if (valid[RETURN_TYPE_START])
    return decide(emit(
      lexer,
      valid,
      next->word && predicate_follows(lexer, text) ? PREDICATE_START
                                                   : RETURN_TYPE_START
    ));
  return UNDECIDED;
}

static inline bool scan_reserved_type_name(
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  const char *text = next->text;
  if (valid[ESCAPED_CONST_START] && spells(next, "const")) {
    bool names_type = const_type_name(lexer, valid[BINDING_MODIFIER_START]);
    if (!next->escaped)
      return names_type && emit(lexer, valid, TYPE_PARAMETER_MODIFIER_START);
    if (!names_type) return emit(lexer, valid, ESCAPED_CONST_START);
  }
  if (
    next->has_escape &&
    (emit(lexer, valid, ESCAPED_RESERVED_IDENTIFIER_START) ||
      emit(lexer, valid, ESCAPED_IDENTIFIER_START))
  )
    return true;
  if (
    valid[BINDING_MODIFIER_START] &&
    !next->escaped &&
    reserved_modifier(text) &&
    strcmp(text, "default")
  )
    return (type_parameter_follows(lexer) &&
             emit(lexer, valid, BINDING_MODIFIER_START)) ||
      emit(lexer, valid, TYPE_PARAMETER_MODIFIER_START);
  lexer->mark_end(lexer);
  return (keyword(next, "extends") &&
           emit(lexer, valid, CONDITIONAL_EXTENDS)) ||
    emit(lexer, valid, RESERVED_TYPE_IDENTIFIER) ||
    emit(lexer, valid, REQUIRED_TYPE_NAME) ||
    emit(lexer, valid, CONSTRAINT_TYPE_NAME);
}

static inline enum Outcome
scan_type_name(TSLexer *lexer, const bool *valid, const NextToken *next) {
  const char *text = next->text;
  if (valid[OPERATOR_NEW_NAME] && spells(next, "new")) {
    lexer->mark_end(lexer);
    return decide(
      emit(lexer, valid, RESERVED_TYPE_IDENTIFIER) ||
      emit(lexer, valid, OPERATOR_NEW_NAME)
    );
  }
  if (
    valid[TYPE_QUERY_IDENTIFIER] &&
    !spells(next, "import") &&
    !keyword(next, "this") &&
    (reserved_word(text) || spells(next, "await") || spells(next, "yield"))
  ) {
    lexer->mark_end(lexer);
    return decide(emit(lexer, valid, TYPE_QUERY_IDENTIFIER));
  }
  bool names_type = valid[REQUIRED_TYPE_NAME] ||
    (valid[CONSTRAINT_TYPE_NAME] && constraint_type_reference(text)) ||
    (valid[RESERVED_TYPE_IDENTIFIER] &&
      next->escaped &&
      spells(next, "function"));
  if (names_type && reserved_type_reference(text))
    return decide(scan_reserved_type_name(lexer, valid, next));
  if (valid[INTRINSIC] && keyword(next, "intrinsic")) {
    lexer->mark_end(lexer);
    return decide(intrinsic_keyword(lexer) && emit(lexer, valid, INTRINSIC));
  }
  return UNDECIDED;
}

static inline enum Outcome
scan_member_start(TSLexer *lexer, const bool *valid, const NextToken *next) {
  const char *text = next->text;
  if (valid[CONSTRUCT_NEW] && spells(next, "new")) {
    if (!next->escaped) lexer->mark_end(lexer);
    bool signature =
      skip_layout(lexer, false) && is_one_of("(<", lexer->lookahead);
    return decide(
      next->escaped
        ? !signature && emit(lexer, valid, ESCAPED_RESERVED_IDENTIFIER_START)
        : signature && emit(lexer, valid, CONSTRUCT_NEW)
    );
  }
  if (valid[CONSTRUCTOR_START] && spells(next, "constructor"))
    return decide(emit(lexer, valid, CONSTRUCTOR_START));
  if (
    valid[INITIALIZED_ACCESSOR_NAME_START] &&
    (spells(next, "get") || spells(next, "set"))
  ) {
    if (skip_layout(lexer, false) && lexer->lookahead == '=')
      return decide(emit(lexer, valid, INITIALIZED_ACCESSOR_NAME_START));
    return decide(
      next->escaped && emit(lexer, valid, ESCAPED_IDENTIFIER_START)
    );
  }
  if (
    valid[TYPE_MEMBER_MODIFIER_START] &&
    (member_modifier(text) || spells(next, "default") || spells(next, "const"))
  )
    return decide(scan_type_member_modifier(lexer, valid, text, next->escaped));
  enum Token start = TOKEN_COUNT;
  bool possible = scan_modifier(lexer, valid, text, &start);
  if (next->escaped && start == ASSERTS_START)
    return decide(emit(lexer, valid, ESCAPED_IDENTIFIER_START));
  if (start != TOKEN_COUNT)
    return decide(
      (!next->escaped || start == STANDALONE_DECLARE_START) &&
      emit(lexer, valid, start)
    );
  return possible && !next->escaped ? FAILED : UNDECIDED;
}

static inline enum Outcome scan_scope_start(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  if (next->first == '{') {
    if (valid[MAPPED_TYPE_START])
      return decide(
        mapped_type_start(lexer) && emit(lexer, valid, MAPPED_TYPE_START)
      );
    if (enter_function(scanner, lexer, valid, OPEN_ASYNC_TO_ASYNC)) {
      lexer->mark_end(lexer);
      return MATCHED;
    }
  }
  if (!next->eof && enter_function(scanner, lexer, valid, BEGIN_ASYNC_TO_ASYNC))
    return MATCHED;
  return UNDECIDED;
}

static inline bool scan_declare(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  bool exported = valid[EXPORTED_AMBIENT_START];
  char word[16];
  bool escaped;
  if (valid[STANDALONE_DECLARE_START]) {
    enum Token start = declare_start(lexer, word);
    if (start != TOKEN_COUNT) return emit(lexer, valid, start);
  } else if (!skip_layout(lexer, true) || !next_name(lexer, word, &escaped))
    return false;
  if (next->escaped) return false;
  if (scanner->function_mode == MODULE_CONTEXT)
    scanner->ambient = ambient_scope(lexer, word, exported);
  return emit(
    lexer,
    valid,
    exported ? EXPORTED_AMBIENT_START : AMBIENT_MODIFIER_START
  );
}

static inline bool starts_expression(TSLexer *lexer, const NextToken *next) {
  if (!expression_word(next->text)) return false;
  if (spells(next, "import")) return import_expression(lexer);
  if (spells(next, "abstract")) return !next_word(lexer, "class", true);
  return !declaration_head(lexer, next->text);
}

static inline bool for_head(const bool *valid) {
  return valid[USING_DECLARATION_START] && !valid[DECLARATION_MODIFIER_START];
}

// Expressions can start arrow functions, pattern elements cannot.
static inline bool pattern_element(const bool *valid) {
  return !valid[ARROW_PARAMETER_OPEN];
}

static inline enum Outcome scan_statement_start(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  const char *text = next->text;
  bool escaped = next->escaped;
  bool async = keyword(next, "async");
  if (
    spells(next, "declare") &&
    (valid[AMBIENT_MODIFIER_START] || valid[EXPORTED_AMBIENT_START])
  )
    return decide(scan_declare(scanner, lexer, valid, next));
  if (
    valid[DECORATED_MODIFIER_START] &&
    !escaped &&
    member_modifier(text) &&
    !spells(next, "export") &&
    !spells(next, "declare")
  ) {
    if (!skip_layout(lexer, !spells(next, "static"))) return FAILED;
    if (async && next_word(lexer, "function", true))
      return decide(emit(lexer, valid, ASYNC_DECLARATION_START));
    scanner->async_declaration |= async;
    return decide(emit(lexer, valid, DECORATED_MODIFIER_START));
  }
  if (
    valid[DECLARATION_MODIFIER_START] &&
    !escaped &&
    (!async || valid[ASYNC_DECLARATION_START]) &&
    declaration_modifier(text)
  ) {
    enum Token start = declaration_start(lexer, text);
    scanner->async_declaration |= async && start == DECLARATION_MODIFIER_START;
    return decide(emit(lexer, valid, start));
  }
  if (
    valid[USING_DECLARATION_START] &&
    (spells(next, "using") || spells(next, "await"))
  ) {
    bool declares =
      using_declaration(lexer, text, valid[DECLARATION_MODIFIER_START]);
    return decide(
      !(declares && escaped) &&
      emit(lexer, valid, declares ? USING_DECLARATION_START : EXPRESSION_START)
    );
  }
  if (valid[GLOBAL_START] && spells(next, "global"))
    return decide(emit(
      lexer,
      valid,
      valid[DECORATED_MODIFIER_START] || declaration_head(lexer, text)
        ? GLOBAL_START
        : EXPRESSION_START
    ));
  if (for_head(valid))
    return escaped && spells(next, "let") ? FAILED : UNDECIDED;
  if (valid[EXPRESSION_START] && starts_expression(lexer, next))
    return decide(emit(lexer, valid, EXPRESSION_START));
  return UNDECIDED;
}

static inline enum Outcome scan_async(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  bool async = keyword(next, "async");
  if (
    (async || (scanner->async_declaration && keyword(next, "function"))) &&
    emit(lexer, valid, ASYNC_DECLARATION_START)
  ) {
    scanner->async_declaration &= async;
    return MATCHED;
  }
  if (async && valid[ASYNC_MODIFIER]) {
    lexer->mark_end(lexer);
    if (!skip_layout(lexer, true)) return FAILED;
    if (identifier_candidate(lexer->lookahead))
      return decide(
        (next_word(lexer, "function", true) &&
          emit(lexer, valid, ASYNC_FUNCTION_MODIFIER)) ||
        emit(lexer, valid, ASYNC_MODIFIER)
      );
    enum ArrowHead head = async_arrow_head(scanner, lexer, head_context(valid));
    return decide(
      (head > POSSIBLE_ARROW_HEAD && emit(lexer, valid, ASYNC_ARROW)) ||
      (head >= POSSIBLE_ARROW_HEAD && emit(lexer, valid, ASYNC_MODIFIER))
    );
  }
  return UNDECIDED;
}

static inline enum Outcome scan_name(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  static const struct {
    const char *word;
    enum Token start;
  } expected[] = {
    {"this", ESCAPED_THIS_START},
    {"target", ESCAPED_TARGET_START},
    {"meta", ESCAPED_META_START},
  };
  const char *text = next->text;
  bool escaped = next->escaped;
  bool await = spells(next, "await");
  bool module = scanner->function_mode == MODULE_CONTEXT;
  if (valid[IMPORT_BEFORE_ANGLE] && keyword(next, "import")) {
    lexer->mark_end(lexer);
    return decide(
      skip_layout(lexer, false) &&
      import_angle(lexer) &&
      emit(lexer, valid, IMPORT_BEFORE_ANGLE)
    );
  }
  if (await && module && valid[MODULE_AWAIT_START]) {
    bool renamed = valid[AWAIT] && next_word(lexer, "as", false);
    if (!renamed) return decide(emit(lexer, valid, MODULE_AWAIT_START));
    if (!escaped) return FAILED;
  }
  if (!next->has_escape) lexer->mark_end(lexer);
  if (escaped && !next->has_escape)
    return decide(emit(lexer, valid, UNICODE_IDENTIFIER));
  bool by_operand = await && !escaped && operand_decides(scanner);
  bool contextual = await || spells(next, "yield");
  bool active = contextual && active_keyword(scanner, text);
  if (contextual && !active && valid[CONTEXTUAL_IDENTIFIER]) {
    bool operates = valid[await ? AWAIT : YIELD] &&
      !valid[ASSERTS_START] &&
      (by_operand ? ambient_operand(scanner, lexer) : same_line_operand(lexer));
    if (operates)
      return decide(
        escaped && emit(lexer, valid, ESCAPED_CONTEXTUAL_NAME_START)
      );
    return decide(emit(
      lexer,
      valid,
      escaped ? ESCAPED_IDENTIFIER_START : CONTEXTUAL_IDENTIFIER
    ));
  }
  if (!escaped) return UNDECIDED;
  for (size_t i = 0; i < LENGTH(expected); i++)
    if (spells(next, expected[i].word) && emit(lexer, valid, expected[i].start))
      return MATCHED;
  if (active && emit(lexer, valid, ESCAPED_CONTEXTUAL_NAME_START))
    return MATCHED;
  if (active || reserved_word(text))
    return decide(
      (!valid[RESERVED_TYPE_IDENTIFIER] &&
        emit(lexer, valid, ESCAPED_RESERVED_IDENTIFIER_START)) ||
      reject_word(lexer)
    );
  return decide(
    (spells(next, "type") && emit(lexer, valid, ESCAPED_TYPE_START)) ||
    (spells(next, "as") && emit(lexer, valid, ESCAPED_AS_START)) ||
    emit(lexer, valid, ESCAPED_IDENTIFIER_START)
  );
}

static inline bool scan_word(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  enum Outcome outcome = scan_type_name(lexer, valid, next);
  if (!outcome) outcome = scan_member_start(lexer, valid, next);
  if (!outcome) outcome = scan_statement_start(scanner, lexer, valid, next);
  if (!outcome) outcome = scan_async(scanner, lexer, valid, next);
  if (!outcome) outcome = scan_name(scanner, lexer, valid, next);
  if (outcome) return outcome == MATCHED;
  enum Token token = same_line_token(scanner, lexer, valid, next);
  if (token == TOKEN_COUNT) return false;
  if (
    (token == AS_OPERATOR || token == SATISFIES_OPERATOR) &&
    arrow_ahead(lexer, false)
  )
    return false;
  return emit(lexer, valid, token);
}

static inline bool scan_punctuator(
  ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  const NextToken *next
) {
  static const struct {
    const char *text;
    enum Token token;
  } operators[] = {
    {"=>", ARROW},
    {"+", PLUS},
    {"-", MINUS},
    {":", LABEL_COLON},
  };
  int32_t first = next->first;
  if (valid[CONSTRUCTOR_START] && is_one_of("'\"", first))
    return quoted_constructor(lexer, first) &&
      emit(lexer, valid, CONSTRUCTOR_START);
  if (
    !for_head(valid) &&
    (is_ascii_digit(first) || is_one_of("([#!~+-'\"/`.<", first)) &&
    emit(lexer, valid, EXPRESSION_START)
  )
    return true;
  if (valid[PATTERN_START] && is_one_of("[{", first))
    return matches_pattern(scanner, lexer, valid, first) &&
      emit(lexer, valid, PATTERN_START);
  if (first == '/') return scan_slash(scanner, lexer, valid);
  if (first == '(' && valid[FUNCTION_TYPE_START])
    return starts_function_type(scanner, lexer) &&
      emit(lexer, valid, FUNCTION_TYPE_START);
  lexer->mark_end(lexer);
  if (first == '[' && valid[DECLARED_INDEX_BRACKET])
    return index_signature_ahead(scanner, lexer) &&
      emit(lexer, valid, DECLARED_INDEX_BRACKET);
  if (first == '(' && valid[ARROW_PARAMETER_OPEN]) {
    // Behind `async`, the parentheses of a call are no expression.
    unsigned async = valid[EXPRESSION_PARENTHESIS] ? 0 : ASYNC_HEAD;
    enum ArrowHead head =
      arrow_head(scanner, lexer, head_context(valid) | async);
    if (head == EXPRESSION_HEAD)
      return emit(lexer, valid, EXPRESSION_PARENTHESIS);
    return (head == DEFINITE_ARROW_HEAD &&
             emit(lexer, valid, DEFINITE_PARAMETER_OPEN)) ||
      (head > POSSIBLE_ARROW_HEAD && emit(lexer, valid, ARROW_PARAMETER_OPEN));
  }
  enum Token same_line = same_line_token(scanner, lexer, valid, next);
  if (same_line != TOKEN_COUNT) return emit(lexer, valid, same_line);
  if (next->angle != TOKEN_COUNT)
    return scan_angle(scanner, lexer, valid, next->angle);
  for (size_t i = 0; i < LENGTH(operators); i++)
    if (spells(next, operators[i].text))
      return emit(lexer, valid, operators[i].token);
  if (is_one_of("]}", first) && skip_layout(lexer, false)) cover_token(lexer);
  return false;
}

static inline bool
scan_boundary(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  lexer->mark_end(lexer);
  if (leave_scope(scanner, lexer, valid) || emit(lexer, valid, STATE_BOUNDARY))
    return true;
  if (valid[SOURCE_START]) return scan_source_start(lexer);
  enum Outcome outcome = scan_word_part(lexer, valid);
  if (outcome) return outcome == MATCHED;
  NextToken next = {
    .first = lexer->lookahead,
    .eof = at_eof(lexer),
    .newline = scanner->after_line_break
  };
  if (next.first == '>' && valid[INSTANTIATION_END])
    return can_close_instantiation(lexer, false) &&
      emit(lexer, valid, INSTANTIATION_END);

  bool operand_ends = valid[END] || valid[TYPE_END] || valid[INFER_END];
  bool ends = !scanner->no_end &&
    (operand_ends ||
      valid[ASI] ||
      valid[DO_SEMICOLON] ||
      valid[LINE_BREAK] ||
      valid[DECLARATION_END]);
  bool comment = take(lexer, '/') && is_one_of("/*", lexer->lookahead);
  next.layout = comment || whitespace(next.first);
  if (next.layout && !ends)
    return comment ? scan_comment_start(scanner, lexer, valid)
                   : scan_whitespace(scanner, lexer, valid);
  if (next.layout) {
    if (!comment && !operand_ends && !valid[DO_SEMICOLON] && spaces(lexer))
      return emit(lexer, valid, WHITESPACE);
    next.first = comment && !comment_tail(lexer, &next.newline, false)
      ? NEXT_EOF
      : next_significant(lexer, &next.newline);
    next.eof = next.first == NEXT_EOF;
    if (next.first == NEXT_OPERATOR) next.first = '/';
  }

  bool generic = valid[GENERIC_PARAMETERS_START];
  if (generic || valid[ARROW_PARAMETERS_START])
    return arrow_head(scanner, lexer, generic ? GENERIC_HEAD : 0) !=
      NO_ARROW_HEAD &&
      (emit(lexer, valid, GENERIC_PARAMETERS_START) ||
        emit(lexer, valid, ARROW_PARAMETERS_START));
  if (
    emit(
      lexer,
      valid,
      next.first == '@' ? PARAMETER_DECORATORS_START : PARAMETER_DECORATORS_END
    )
  )
    return true;
  if (valid[QUERY_NAME_START] && !next.eof) {
    scanner->query_shift = shift_follows_query(lexer);
    return emit(lexer, valid, QUERY_NAME_START);
  }
  if (next.first == '#' && valid[PRIVATE_IDENTIFIER] && !next.layout)
    return scan_private_name(lexer, valid);
  if (valid[EXPRESSION_START]) scanner->async_declaration = false;
  if (!read_next(scanner, lexer, valid, &next)) return false;
  if (valid[INFER_END]) return scan_infer_end(scanner, lexer, valid, &next);

  if (ends) outcome = scan_end(scanner, lexer, valid, &next);
  if (!outcome) outcome = scan_module_part(scanner, lexer, valid, &next);
  if (!outcome) outcome = scan_member_end(lexer, valid, &next);
  if (!outcome) outcome = scan_line_start(scanner, lexer, valid, &next);
  if (!outcome) outcome = scan_declaration_head(scanner, lexer, valid, &next);
  if (!outcome) outcome = scan_type_start(scanner, lexer, valid, &next);
  if (!outcome) outcome = scan_scope_start(scanner, lexer, valid, &next);
  if (outcome) return outcome == MATCHED;
  return next.word ? scan_word(scanner, lexer, valid, &next)
                   : scan_punctuator(scanner, lexer, valid, &next);
}

static inline bool comment_piece(TSLexer *lexer, const bool *valid) {
  if (valid[LINE_COMMENT_END]) {
    if (lexer->lookahead < 0) return false;
    bool empty = at_eof(lexer) || line_end(lexer->lookahead);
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
  if (take(lexer, '\\')) {
    if (!take(lexer, 'u')) return false;
    lexer->mark_end(lexer);
    return emit(lexer, valid, IDENTIFIER_ESCAPE_START);
  }
  bool private_name = !valid[IDENTIFIER_END] && take(lexer, '#');
  if (private_name) lexer->mark_end(lexer);
  bool any = read_name_text(lexer, identifier_kind, 1, false);
  return emit(
    lexer,
    valid,
    any || private_name ? IDENTIFIER_TEXT : IDENTIFIER_END
  );
}

static inline bool
scan_javascript(ScannerState *scanner, TSLexer *lexer, const bool *valid) {
  if (valid[ERROR_SENTINEL]) {
    if (surrogate_or_supplementary(lexer->lookahead))
      return scan_source_character(lexer, valid);
    if (scanner->regexp.mode == JAVASCRIPT && take(lexer, '/'))
      return scan_slash(scanner, lexer, valid);
    return scanner->regexp.mode != JAVASCRIPT &&
      !scanner->regexp.has_inner_slash &&
      lexer->lookahead == '/' &&
      close_regexp(&scanner->regexp, lexer, valid);
  }
  if (valid[IDENTIFIER_TEXT] || valid[IDENTIFIER_END]) {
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
  if (
    (valid[SIMPLE_ESCAPE] || valid[INVALID_TEMPLATE_ESCAPE]) &&
    lexer->lookahead == '\\'
  )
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

static void switch_decorator_context(ScannerState *scanner, bool start) {
  static const unsigned char switched[] = {
    [ASYNC_FUNCTION] = ORDINARY_FUNCTION,
    [ORDINARY_FUNCTION] = ASYNC_FUNCTION,
    [GENERATOR_FUNCTION] = ASYNC_GENERATOR_FUNCTION,
    [ASYNC_GENERATOR_FUNCTION] = GENERATOR_FUNCTION,
    [MODULE_CONTEXT] = MODULE_CONTEXT,
  };
  if (
    start &&
    scanner->ambient == AMBIENT_CLASS &&
    !active_keyword(scanner, "await")
  )
    scanner->ambient = AMBIENT_CLASS_DECORATORS;
  else if (!start && scanner->ambient == AMBIENT_CLASS_DECORATORS)
    scanner->ambient = AMBIENT_CLASS;
  else scanner->function_mode = switched[scanner->function_mode];
}

static void finish_token(ScannerState *scanner, TSSymbol symbol) {
  if (
    symbol == PARAMETER_DECORATORS_START || symbol == PARAMETER_DECORATORS_END
  )
    switch_decorator_context(scanner, symbol == PARAMETER_DECORATORS_START);
  if (
    symbol != DIVIDE &&
    symbol != SAME_LINE_BRACKET &&
    (symbol != WHITESPACE || scanner->after_line_break)
  )
    scanner->pending_slashes = 0;
  bool layout = symbol == WHITESPACE ||
    symbol == NO_END ||
    (symbol >= LINE_COMMENT_START && symbol <= BLOCK_COMMENT_END);
  if (
    scanner->unclosed_angles &&
    !layout &&
    symbol != END_LINE_BREAK &&
    symbol != LESS_THAN &&
    symbol != UNICODE_IDENTIFIER &&
    symbol != ESCAPED_IDENTIFIER_START &&
    symbol != HEX4_DIGITS &&
    symbol != CODE_POINT &&
    !(symbol >= IDENTIFIER_TEXT && symbol <= IDENTIFIER_END)
  )
    scanner->unclosed_angles = 0;
  if (
    !layout &&
    symbol != END &&
    symbol != ITERATION_SEPARATOR &&
    symbol != DECLARATION_END &&
    !(symbol >= RESTORE_ASYNC && symbol <= RESTORE_MODULE)
  )
    scanner->after_line_break = false;
  if (symbol != END_LINE_BREAK) scanner->line_start_is = false;
  if (symbol == DOUBLE_ANGLE_START) scanner->query_shift = false;
  if (!layout) scanner->no_end = scanner->comment_covered = false;
}

static inline bool scan(void *payload, TSLexer *lexer, const bool *valid) {
  ScannerState *scanner = payload;
  if (!scanner) return false;
  ScannerState next = *scanner;
  if (!scan_javascript(&next, lexer, valid)) return false;
  finish_token(&next, lexer->result_symbol);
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
state_after(const TSLanguage *lang, const TSSymbol *tokens, unsigned count) {
  TSStateId states[16] = {1};
  unsigned size = 1;
  while (count) {
    unsigned entry = parse_entry(lang, states[size - 1], *tokens);
    const TSParseActionEntry *actions = &lang->parse_actions[entry];
    TSParseAction action = actions[actions->entry.count].action;
    TSStateId next = 0;
    if (action.type == TSParseActionTypeShift) {
      next = action.shift.state;
      tokens++;
      count--;
    } else if (action.reduce.child_count < size) {
      size -= action.reduce.child_count;
      next = parse_entry(lang, states[size - 1], action.reduce.symbol);
    }
    if (!entry || !next || size == LENGTH(states)) return 0;
    states[size++] = next;
  }
  return states[size - 1];
}

static TSSymbol
symbol_named(const TSLanguage *lang, uint32_t count, const char *name) {
  while (--count && strcmp(lang->symbol_names[count], name)) {
  }
  return lang->public_symbol_map[count];
}

static TSSymbol token_named(const TSLanguage *lang, const char *name) {
  return symbol_named(lang, lang->token_count, name);
}

static TypeLookahead type_lookahead(const TSLanguage *lang) {
  TypeLookahead types = {
    .array_pattern = symbol_named(lang, lang->symbol_count, "array_pattern"),
    .object_pattern = symbol_named(lang, lang->symbol_count, "object_pattern"),
    .close_angle = token_named(lang, ">"),
  };
  const TSSymbol *symbols = lang->external_scanner.symbol_map;
  const TSSymbol type_arguments[] = {
    symbols[SOURCE_START],
    symbols[EXPRESSION_START],
    lang->keyword_capture_token,
    symbols[COMMITTED_TYPE_ANGLE],
    symbols[TYPE_ARGUMENT_START],
    symbols[FUNCTION_TYPE_START],
    token_named(lang, "("),
    symbols[STATE_BOUNDARY],
    symbols[BEGIN_ASYNC_TO_ORDINARY],
    symbols[STATE_BOUNDARY],
  };
  const TSSymbol assertion[] = {
    symbols[SOURCE_START],
    symbols[EXPRESSION_START],
    token_named(lang, "delete"),
    symbols[LESS_THAN],
  };
  const TSSymbol generic_arrow[] = {
    symbols[SOURCE_START],
    symbols[EXPRESSION_START],
    symbols[ARROW_ANGLE],
  };
  const TSSymbol async_arrow[] = {
    symbols[SOURCE_START],
    symbols[EXPRESSION_START],
    symbols[ASYNC_ARROW],
    symbols[ARROW_PARAMETER_OPEN],
  };
  const TSSymbol branch[] = {
    symbols[SOURCE_START],
    symbols[EXPRESSION_START],
    lang->keyword_capture_token,
    symbols[CONDITIONAL_START],
    token_named(lang, "?"),
  };
  const TSSymbol arrow[] = {
    symbols[SOURCE_START],
    symbols[EXPRESSION_START],
    symbols[ARROW_PARAMETER_OPEN],
    symbols[BEGIN_ASYNC_TO_ORDINARY],
    symbols[STATE_BOUNDARY],
    token_named(lang, ")"),
    symbols[RESTORE_ASYNC],
    token_named(lang, ":"),
  };
  const TSSymbol condition[] = {
    symbols[SOURCE_START],
    symbols[EXPRESSION_START],
    lang->keyword_capture_token,
    symbols[COMMITTED_TYPE_ANGLE],
    symbols[TYPE_ARGUMENT_START],
    lang->keyword_capture_token,
    symbols[CONDITIONAL_EXTENDS],
    token_named(lang, "infer"),
    lang->keyword_capture_token,
    symbols[INFER_EXTENDS],
  };
  types.start[TYPE_ARGUMENTS] = state_after(lang, type_arguments, 4);
  types.start[ASSERTED_TYPE] = state_after(lang, assertion, LENGTH(assertion));
  types.start[PARAMETER_PATTERN] =
    state_after(lang, type_arguments, LENGTH(type_arguments));
  types.start[ARROW_TYPE_PARAMETERS] =
    state_after(lang, generic_arrow, LENGTH(generic_arrow));
  types.start[ARROW_PARAMETERS] = state_after(lang, arrow, 3);
  types.start[ASYNC_ARROW_PARAMETERS] =
    state_after(lang, async_arrow, LENGTH(async_arrow));
  types.start[ARROW_RETURN_TYPE] = state_after(lang, arrow, LENGTH(arrow));
  TSStateId start = state_after(lang, branch, LENGTH(branch));
  types.start[BRANCH_ARROW_BODY] = parse_entry(
    lang,
    start,
    symbol_named(lang, lang->symbol_count, "_arrow_head")
  );
  types.start[ASYNC_BRANCH_ARROW_BODY] = parse_entry(
    lang,
    start,
    symbol_named(lang, lang->symbol_count, "_async_arrow_head")
  );
  types.start[CONDITION] = state_after(lang, condition, LENGTH(condition));
  TSSymbol pattern[] = {
    symbols[SOURCE_START],
    symbols[EXPRESSION_START],
    symbols[PATTERN_START],
    token_named(lang, "["),
  };
  types.start[ASSIGNMENT_ARRAY_PATTERN] =
    state_after(lang, pattern, LENGTH(pattern));
  pattern[3] = token_named(lang, "{");
  types.start[ASSIGNMENT_OBJECT_PATTERN] =
    state_after(lang, pattern, LENGTH(pattern));
  return types;
}

static void *grow(void *items, uint32_t *capacity, size_t width) {
  if (*capacity > UINT32_MAX / 2) return NULL;
  uint32_t next = *capacity ? *capacity * 2 : 16;
  if (next > SIZE_MAX / width) return NULL;
  void *result = ts_realloc(items, next * width);
  if (result) *capacity = next;
  return result;
}

typedef struct {
  uint32_t pos;
  enum LookaheadGoal goal;
  unsigned char function_mode, context, result;
} Decision;

typedef struct {
  Decision *items;
  uint32_t size, capacity;
  // A nested lookahead reached a limit.
  bool exhausted;
} Decisions;

static void remember(Decisions *decisions, Decision decision) {
  if (decisions->size == decisions->capacity) {
    Decision *items =
      grow(decisions->items, &decisions->capacity, sizeof(*items));
    if (!items) return;
    decisions->items = items;
  }
  decisions->items[decisions->size++] = decision;
}

enum { FORK_LIMIT = 64, DEPTH_LIMIT = 16 };

typedef struct {
  TSLexer lexer;
  TSLexer *source;
  int32_t *text;
  uint32_t size, capacity, pos, end, forks;
  bool failed, body_ended;
  const TSLanguage *lang;
  const ScannerState *scanner;
  enum LookaheadGoal goal;
  Decision decision;
  Decisions own, *decisions;
} TypeParser;

static bool type_eof(const TSLexer *lexer) {
  const TypeParser *parser = (const TypeParser *)lexer;
  return parser->pos == parser->size &&
    (parser->failed || parser->source->eof(parser->source));
}

static void type_seek(TypeParser *parser, uint32_t pos) {
  parser->pos = pos;
  if (pos < parser->size) parser->lexer.lookahead = parser->text[pos];
  else parser->lexer.lookahead = parser->failed ? 0 : parser->source->lookahead;
}

static void type_advance(TSLexer *lexer, bool skip) {
  (void)skip;
  TypeParser *parser = (TypeParser *)lexer;
  if (type_eof(lexer)) return;
  if (parser->pos == parser->size) {
    if (parser->size == parser->capacity) {
      int32_t *text = grow(parser->text, &parser->capacity, sizeof(*text));
      if (!text) {
        parser->failed = true;
        lexer->lookahead = 0;
        return;
      }
      parser->text = text;
    }
    parser->text[parser->size++] = parser->source->lookahead;
    advance(parser->source);
  }
  type_seek(parser, parser->pos + 1);
}

static void type_mark_end(TSLexer *lexer) {
  TypeParser *parser = (TypeParser *)lexer;
  parser->end = parser->pos;
}

typedef struct {
  ScannerState scanner;
  uint32_t end;
  TSSymbol symbol;
} TypeToken;

typedef struct {
  TSStateId *states;
  uint32_t size, capacity, pos;
  ScannerState scanner;
  TypeToken token;
  bool has_token;
} TypePath;

static bool push_state(TypePath *path, TSStateId state) {
  if (path->size == path->capacity) {
    TSStateId *states = grow(path->states, &path->capacity, sizeof(state));
    if (!states) return false;
    path->states = states;
  }
  path->states[path->size++] = state;
  return true;
}

typedef struct {
  TypePath *items;
  uint32_t size, capacity;
} TypePaths;

static TypePath *
fork_path(TypeParser *parser, TypePaths *pending, const TypePath *path) {
  if (parser->forks == FORK_LIMIT) return NULL;
  parser->forks++;
  if (pending->size == pending->capacity) {
    TypePath *items = grow(pending->items, &pending->capacity, sizeof(*items));
    if (!items) return NULL;
    pending->items = items;
  }
  size_t length = path->size * sizeof(*path->states);
  TSStateId *states = ts_malloc(length);
  if (!states) return NULL;
  memcpy(states, path->states, length);
  TypePath *branch = &pending->items[pending->size++];
  *branch = *path;
  branch->states = states;
  branch->capacity = path->size;
  return branch;
}

static unsigned
path_entry(const TypeParser *parser, const TypePath *path, TSSymbol symbol) {
  return parse_entry(parser->lang, path->states[path->size - 1], symbol);
}

static TypeToken read_type_token(TypeParser *parser, const TypePath *path) {
  const TSLanguage *lang = parser->lang;
  TSLexer *lexer = &parser->lexer;
  TSLexerMode mode = lang->lex_modes[path->states[path->size - 1]];
  TypeToken token = {
    .symbol = ts_builtin_sym_error,
    .scanner = path->scanner,
    .end = path->pos
  };
  if (mode.lex_state == UINT16_MAX) {
    token.symbol = ts_builtin_sym_end;
    return token;
  }
  type_seek(parser, path->pos);
  parser->end = UINT32_MAX;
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
    token.end = parser->end == UINT32_MAX ? parser->pos : parser->end;
    return token;
  }
  type_seek(parser, path->pos);
  if (!lang->lex_fn(lexer, mode.lex_state)) return token;
  token.symbol = lexer->result_symbol;
  token.end = parser->end;
  if (token.symbol == lang->keyword_capture_token) {
    type_seek(parser, path->pos);
    if (lang->keyword_lex_fn(lexer, 0) && parser->end == token.end) {
      TSSymbol word = lexer->result_symbol;
      if (path_entry(parser, path, word)) token.symbol = word;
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

enum TypeStep { TYPE_DEAD, TYPE_CONTINUE, TYPE_COMPLETE };

static enum TypeStep shift_token(TypePath *path, TSParseAction action) {
  const TypeToken *token = &path->token;
  if (!action.shift.extra) {
    if (!push_state(path, action.shift.state)) return TYPE_DEAD;
  } else if (
    path->pos == token->end &&
    path->scanner.after_line_break == token->scanner.after_line_break &&
    !token->scanner.no_end
  )
    return TYPE_DEAD;
  path->pos = token->end;
  path->scanner = token->scanner;
  path->has_token = false;
  return TYPE_CONTINUE;
}

static bool colon_ahead(TSLexer *lexer) {
  return skip_layout(lexer, false) && lexer->lookahead == ':';
}

static bool completes_goal(TypeParser *parser, const TypePath *path) {
  switch (parser->goal) {
    case ARROW_RETURN_TYPE:
      return arrow_ahead(&parser->lexer, false);
    case BRANCH_ARROW_BODY:
    case ASYNC_BRANCH_ARROW_BODY:
      parser->body_ended = true;
      return colon_ahead(&parser->lexer);
    case CONDITION:
      return path->token.symbol ==
        parser->lang->external_scanner.symbol_map[CONDITIONAL_START];
    case ARROW_TYPE_PARAMETERS:
    case ARROW_PARAMETERS:
    case ASYNC_ARROW_PARAMETERS:
    case ASSIGNMENT_ARRAY_PATTERN:
    case ASSIGNMENT_OBJECT_PATTERN:
      return true;
    default:
      return false;
  }
}

static enum TypeStep
reduce_path(TypeParser *parser, TypePath *path, TSParseAction action) {
  const TSLanguage *lang = parser->lang;
  TSLexer *lexer = &parser->lexer;
  TSSymbol symbol = action.reduce.symbol;
  type_seek(parser, path->pos);
  if (action.reduce.child_count >= path->size)
    return completes_goal(parser, path) ? TYPE_COMPLETE : TYPE_DEAD;
  TSStateId state = path->states[path->size - 1];
  path->size -= action.reduce.child_count;
  if (lang->lex_modes[state].lex_state == UINT16_MAX) {
    path->has_token = false;
    return TYPE_CONTINUE;
  }
  if (
    parser->goal == PARAMETER_PATTERN &&
    path->size == 1 &&
    (symbol == parser->scanner->types.array_pattern ||
      symbol == parser->scanner->types.object_pattern)
  )
    return continues_function_head(lexer) ? TYPE_COMPLETE : TYPE_DEAD;
  state = path_entry(parser, path, symbol);
  return state && push_state(path, state) ? TYPE_CONTINUE : TYPE_DEAD;
}

static enum TypeStep
type_step(TypeParser *parser, TypePath *path, TSParseAction action) {
  if (action.type == TSParseActionTypeShift) {
    if (
      parser->goal != ASSERTED_TYPE ||
      path->size > 2 ||
      path->token.symbol != parser->scanner->types.close_angle
    )
      return shift_token(path, action);
    type_seek(parser, path->token.end);
    return ambient_operand(&path->scanner, &parser->lexer) ? TYPE_COMPLETE
                                                           : TYPE_DEAD;
  }
  return action.type == TSParseActionTypeReduce
    ? reduce_path(parser, path, action)
    : TYPE_DEAD;
}

static enum TypeStep
advance_path(TypeParser *parser, TypePath *path, TypePaths *pending) {
  type_seek(parser, path->pos);
  if (
    parser->goal == TYPE_ARGUMENTS &&
    path->size <= 2 &&
    parser->lexer.lookahead == '>' &&
    path_entry(parser, path, parser->scanner->types.close_angle)
  )
    return can_close_instantiation(&parser->lexer, true) ? TYPE_COMPLETE
                                                         : TYPE_DEAD;
  if (!path->has_token) {
    path->token = read_type_token(parser, path);
    path->has_token = true;
  }
  TSSymbol symbol = path->token.symbol;
  const TSParseActionEntry *actions =
    &parser->lang->parse_actions
       [symbol == ts_builtin_sym_error ? 0 : path_entry(parser, path, symbol)];
  unsigned count = actions->entry.count;
  for (; count > 1; --count) {
    TSParseAction action = actions[count].action;
    if (action.type == TSParseActionTypeShift && action.shift.repetition)
      continue;
    TypePath *branch = fork_path(parser, pending, path);
    if (!branch) continue;
    enum TypeStep step = type_step(parser, branch, action);
    if (step != TYPE_CONTINUE) ts_free(pending->items[--pending->size].states);
    if (step == TYPE_COMPLETE) return step;
  }
  return count ? type_step(parser, path, actions[1].action) : TYPE_DEAD;
}

static void open_lookahead(
  TypeParser *parser,
  const ScannerState *scanner,
  TSLexer *lexer,
  enum LookaheadGoal goal,
  unsigned context
) {
  const TypeParser *outer =
    scanner->types.depth ? (const TypeParser *)lexer : NULL;
  *parser = (TypeParser){
    .lexer =
      {.lookahead = lexer->lookahead,
        .advance = type_advance,
        .mark_end = type_mark_end,
        .eof = type_eof},
    .source = lexer,
    .lang = tree_sitter_typescript(),
    .scanner = scanner,
    .decision = {
      .pos = outer ? outer->decision.pos + outer->pos : 0,
      .goal = goal,
      .function_mode =
        goal == PARAMETER_PATTERN ? ORDINARY_FUNCTION : scanner->function_mode,
      .context = (unsigned char)context,
    },
  };
  parser->decisions = outer ? outer->decisions : &parser->own;
}

static const Decision *known_decision(const TypeParser *parser) {
  const Decisions *decisions = parser->decisions;
  for (uint32_t i = 0; i < decisions->size; ++i) {
    const Decision *decision = &decisions->items[i];
    if (
      decision->pos == parser->decision.pos &&
      decision->goal == parser->decision.goal &&
      decision->function_mode == parser->decision.function_mode &&
      decision->context == parser->decision.context
    )
      return decision;
  }
  return NULL;
}

static unsigned char close_lookahead(TypeParser *parser, unsigned result) {
  parser->decision.result = (unsigned char)result;
  if (parser->scanner->types.depth)
    remember(parser->decisions, parser->decision);
  ts_free(parser->own.items);
  ts_free(parser->text);
  return parser->decision.result;
}

static bool run_lookahead(TypeParser *parser, enum LookaheadGoal goal) {
  const ScannerState *scanner = parser->scanner;
  const TypeLookahead *types = &scanner->types;
  TypePath path = {
    .pos = parser->pos,
    .scanner = {
      .types = *types,
      .ambient = scanner->ambient,
      .function_mode = parser->decision.function_mode
    }
  };
  parser->goal = goal;
  parser->forks = 0;
  path.scanner.types.depth++;
  TypePaths pending = {0};
  enum TypeStep step =
    types->depth < DEPTH_LIMIT && push_state(&path, types->start[goal])
    ? TYPE_CONTINUE
    : TYPE_DEAD;
  bool long_text = false;
  while (step == TYPE_CONTINUE && !parser->decisions->exhausted) {
    if (goal == TYPE_ARGUMENTS && !long_text && path.pos > 64) {
      long_text = true;
      type_seek(parser, 0);
      if (unclosed_type_list(&parser->lexer)) break;
    }
    step = advance_path(parser, &path, &pending);
    if (step == TYPE_DEAD && pending.size) {
      ts_free(path.states);
      path = pending.items[--pending.size];
      step = TYPE_CONTINUE;
    }
  }
  ts_free(path.states);
  while (pending.size) ts_free(pending.items[--pending.size].states);
  ts_free(pending.items);
  return step == TYPE_COMPLETE;
}

static bool leaves_angles(TypeParser *parser, uint32_t *unclosed) {
  if (!unclosed) return false;
  *unclosed = unclosed_angles(&parser->lexer);
  type_seek(parser, 0);
  if (*unclosed) ts_free(parser->text);
  return *unclosed;
}

static bool matches_lookahead(
  const ScannerState *scanner,
  TSLexer *lexer,
  enum LookaheadGoal goal,
  uint32_t *unclosed
) {
  TypeParser parser;
  open_lookahead(&parser, scanner, lexer, goal, 0);
  const Decision *known = known_decision(&parser);
  if (known) return known->result;
  if (leaves_angles(&parser, unclosed)) return false;
  return close_lookahead(&parser, run_lookahead(&parser, goal));
}

// In a true branch, the body has to end in front of the colon.
static enum ArrowHead typed_arrow(TypeParser *parser, unsigned context) {
  TSLexer *lexer = &parser->lexer;
  if (!run_lookahead(parser, ARROW_RETURN_TYPE)) return NO_ARROW_HEAD;
  if (!(context & BRANCH_HEAD)) return ARROW_HEAD;
  advance(lexer);
  uint32_t body = parser->pos;
  Brackets brackets = {.depth = 1, .closers = {'}'}};
  if (
    skip_layout(lexer, false) &&
    take(lexer, '{') &&
    skip_brackets(lexer, &brackets, 0, false)
  )
    return colon_ahead(lexer) ? ARROW_HEAD : EXPRESSION_HEAD;
  type_seek(parser, body);
  parser->body_ended = false;
  if (
    run_lookahead(
      parser,
      context & ASYNC_HEAD ? ASYNC_BRANCH_ARROW_BODY : BRANCH_ARROW_BODY
    )
  )
    return ARROW_HEAD;
  return parser->body_ended ? EXPRESSION_HEAD : POSSIBLE_ARROW_HEAD;
}

static enum ArrowHead arrow_tail(TypeParser *parser, unsigned context) {
  TSLexer *lexer = &parser->lexer;
  if (!skip_layout(lexer, false)) return NO_ARROW_HEAD;
  if (at_eof(lexer)) return POSSIBLE_ARROW_HEAD;
  if (take(lexer, ':')) return typed_arrow(parser, context);
  return take(lexer, '=') && lexer->lookahead == '>' ? ARROW_HEAD
                                                     : NO_ARROW_HEAD;
}

static enum ArrowHead
arrow_head(const ScannerState *scanner, TSLexer *lexer, unsigned context) {
  TypeParser parser;
  enum LookaheadGoal goal =
    context & ASYNC_HEAD ? ASYNC_ARROW_PARAMETERS : ARROW_PARAMETERS;
  open_lookahead(&parser, scanner, lexer, goal, context);
  const Decision *known = known_decision(&parser);
  if (known) return known->result;
  Brackets brackets = {.depth = 1, .closers = {')'}};
  bool definite = false;
  enum ArrowHead head = scan_parameters(
    scanner,
    &parser.lexer,
    &brackets,
    context & GENERIC_HEAD,
    &definite
  );
  if (brackets.ambiguous_slash) {
    if (scanner->types.depth == DEPTH_LIMIT) parser.decisions->exhausted = true;
    type_seek(&parser, 0);
    if (run_lookahead(&parser, goal)) {
      head = ARROW_HEAD;
      brackets.depth = 0;
    }
  }
  if (head == ARROW_HEAD && !brackets.depth)
    head = arrow_tail(&parser, definite ? 0 : context);
  if (parser.decisions->exhausted) head = POSSIBLE_ARROW_HEAD;
  if (head == ARROW_HEAD && definite) head = DEFINITE_ARROW_HEAD;
  return close_lookahead(&parser, head);
}

static enum ArrowHead generic_arrow_head(
  const ScannerState *scanner,
  TSLexer *lexer,
  unsigned context,
  uint32_t *unclosed
) {
  TypeParser parser;
  enum LookaheadGoal goal = ARROW_TYPE_PARAMETERS;
  open_lookahead(&parser, scanner, lexer, goal, context);
  const Decision *known = known_decision(&parser);
  if (known) return known->result;
  if (leaves_angles(&parser, unclosed)) return POSSIBLE_ARROW_HEAD;
  return close_lookahead(
    &parser,
    run_lookahead(&parser, goal) && take(&parser.lexer, '(')
      ? arrow_head(scanner, &parser.lexer, context | GENERIC_HEAD)
      : POSSIBLE_ARROW_HEAD
  );
}

static bool continues_pattern(TSLexer *lexer, const bool *valid) {
  if (!skip_layout(lexer, false)) return false;
  int32_t next = lexer->lookahead;
  if (take(lexer, '=')) return !is_one_of("=>", lexer->lookahead);
  if (pattern_element(valid)) return is_one_of(",]}", next);
  char word[16];
  bool escaped;
  return for_head(valid) &&
    next_name(lexer, word, &escaped) &&
    !escaped &&
    (!strcmp(word, "of") || !strcmp(word, "in"));
}

static bool matches_pattern(
  const ScannerState *scanner,
  TSLexer *lexer,
  const bool *valid,
  int32_t opener
) {
  bool element = pattern_element(valid);
  // A literal accepts whatever a pattern accepts.
  if (!element && scanner->types.depth) return false;
  TypeParser parser;
  enum LookaheadGoal goal =
    opener == '[' ? ASSIGNMENT_ARRAY_PATTERN : ASSIGNMENT_OBJECT_PATTERN;
  open_lookahead(&parser, scanner, lexer, goal, 0);
  const Decision *known = known_decision(&parser);
  if (known) return known->result;
  Brackets brackets = {.depth = 1, .closers = {(char)(opener + 2)}};
  bool closed = skip_brackets(&parser.lexer, &brackets, 0, false);
  bool matches = closed && continues_pattern(&parser.lexer, valid);
  type_seek(&parser, 0);
  if (matches && !element)
    matches = run_lookahead(&parser, goal) ||
      parser.forks == FORK_LIMIT ||
      parser.decisions->exhausted;
  else if (brackets.ambiguous_slash)
    matches = run_lookahead(&parser, goal) &&
      take(&parser.lexer, opener + 2) &&
      continues_pattern(&parser.lexer, valid);
  return close_lookahead(&parser, matches);
}

void *tree_sitter_typescript_external_scanner_create(void) {
  ScannerState *scanner = ts_calloc(1, sizeof(ScannerState));
  if (!scanner) return NULL;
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
