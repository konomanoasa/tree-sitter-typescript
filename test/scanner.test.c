#include <assert.h>
#include "../src/scanner.c"

static void function_and_regexp_context_survive_serialization(void) {
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  ScannerState state = {
    .function_mode = GENERATOR_FUNCTION,
    .after_line_break = true,
    .regexp = {
      .mode = REGEXP_V,
      .has_named_capture = true,
      .has_inner_slash = true,
      .capture_count = 300
    }
  };
  unsigned length = serialize(&state, buffer);
  ScannerState restored = {0};
  deserialize(&restored, buffer, length);
  assert(restored.function_mode == GENERATOR_FUNCTION);
  assert(restored.after_line_break);
  assert(restored.regexp.mode == REGEXP_V);
  assert(restored.regexp.has_named_capture);
  assert(restored.regexp.has_inner_slash);
  assert(restored.regexp.capture_count == 300);
  deserialize(&restored, NULL, 0);
  assert(restored.function_mode == MODULE_CONTEXT);
  assert(serialize(&restored, buffer) == 0);
}

typedef struct {
  TSLexer lexer;
  const unsigned char *text;
  size_t position, length, end;
} TestInput;

static bool mock_eof(const TSLexer *lexer) {
  const TestInput *input = (const TestInput *)lexer;
  return input->position == input->length;
}

static void mock_advance(TSLexer *lexer, bool skip) {
  (void)skip;
  TestInput *input = (TestInput *)lexer;
  assert(!mock_eof(lexer));
  lexer->lookahead = input->text[++input->position];
}

static void mock_mark_end(TSLexer *lexer) {
  TestInput *input = (TestInput *)lexer;
  input->end = input->position;
}

static TestInput input_for(const char *text) {
  return (
    TestInput
  ){.lexer =
      {.lookahead = text[0],
        .advance = mock_advance,
        .mark_end = mock_mark_end,
        .eof = mock_eof},
    .text = (const unsigned char *)text,
    .length = strlen(text)};
}

static void looking_ahead_marks_only_the_opening_angle(void) {
  const bool valid[TOKEN_COUNT] = {
    [LESS_THAN] = true,
    [COMMITTED_TYPE_ANGLE] = true
  };
  static const struct {
    const char *text;
    enum Token token;
  } cases[] = {
    {"< /*empty*/ >(x)", COMMITTED_TYPE_ANGLE},
    {"<// comment\n>(x)", COMMITTED_TYPE_ANGLE},
    {"<A /* a */ , B /**/ >(x)", COMMITTED_TYPE_ANGLE},
    {"<>/*\n*/x", COMMITTED_TYPE_ANGLE},
    {"<> x", LESS_THAN},
    {"<F<>>\nx", COMMITTED_TYPE_ANGLE},
    {"<( /* gap */ (in))>(x)", COMMITTED_TYPE_ANGLE},
    {"<( /* gap */ (break))>(x)", LESS_THAN},
    {"<\\u0061ny>(x)", COMMITTED_TYPE_ANGLE},
    {"<\\u0061ny> x", LESS_THAN},
    {"<A<B>, C>/*\n*/x", COMMITTED_TYPE_ANGLE},
    {"<A, B, C, D>(x)", COMMITTED_TYPE_ANGLE},
    {"<A<B>, C> x", LESS_THAN},
    {"<A, B, C, D, E + F>\nx", LESS_THAN},
    {"<A<B", LESS_THAN},
    {"<new C.D>/*\n*/x", COMMITTED_TYPE_ANGLE},
    {"<new C.D()>\nx", LESS_THAN},
    {"<A | new C<T>>\nx", COMMITTED_TYPE_ANGLE},
    {"<new (x | y)>\nx", COMMITTED_TYPE_ANGLE},
    {"<new (x || y)>\nx", LESS_THAN},
    {"<new (x).Result>\nx", COMMITTED_TYPE_ANGLE},
    {"<new [f()]>\nx", COMMITTED_TYPE_ANGLE},
    {"<new {a: f()}>\nx", COMMITTED_TYPE_ANGLE}
  };
  ScannerState *scanner = tree_sitter_typescript_external_scanner_create();
  for (size_t i = 0; i < LENGTH(cases); ++i) {
    TestInput input = input_for(cases[i].text);
    assert(scan(scanner, &input.lexer, valid));
    assert(input.lexer.result_symbol == cases[i].token);
    assert(input.end == 1);
  }
  tree_sitter_typescript_external_scanner_destroy(scanner);
}

static void comparison_lookahead_reserves_the_inner_type_arguments(void) {
  bool valid[TOKEN_COUNT] = {[LESS_THAN] = true};
  ScannerState *scanner = tree_sitter_typescript_external_scanner_create();
  TestInput input = input_for("<A /* < */ <B.C<D<E>(x);");
  assert(scan(scanner, &input.lexer, valid));
  assert(input.end == 1 && input.lexer.result_symbol == LESS_THAN);

  valid[COMMITTED_TYPE_ANGLE] = true;
  const char *rest[] = {"<B.C<D<E>(x);", "<D<E>(x);"};
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  for (size_t i = 0; i < LENGTH(rest); ++i) {
    unsigned length = serialize(scanner, buffer);
    deserialize(scanner, buffer, length);
    input = input_for(rest[i]);
    assert(scan(scanner, &input.lexer, valid));
    assert(input.lexer.result_symbol == LESS_THAN);
    assert(input.position == 1 && input.end == 1);
  }
  assert(serialize(scanner, buffer) == 0);
  input = input_for("<E>(x);");
  assert(scan(scanner, &input.lexer, valid));
  assert(input.lexer.result_symbol == COMMITTED_TYPE_ANGLE);
  tree_sitter_typescript_external_scanner_destroy(scanner);
}

static void overlapping_regexp_classes_mark_only_the_opening_slash(void) {
  const bool valid[TOKEN_COUNT] = {[RX_OPEN_ORDINARY] = true};
  ScannerState state = {.function_mode = MODULE_CONTEXT};
  TestInput input = input_for("/[a/[b/[c");
  assert(scan(&state, &input.lexer, valid));
  assert(input.lexer.result_symbol == RX_OPEN_ORDINARY);
  assert(input.end == 1 && state.regexp.has_inner_slash);
}

static void recovery_reuses_the_unterminated_class_lookahead(void) {
  const bool recovery[TOKEN_COUNT] = {[ERROR_SENTINEL] = true, [DIVIDE] = true};
  const bool regexp[TOKEN_COUNT] = {[RX_OPEN_ORDINARY] = true};
  const bool bracket[TOKEN_COUNT] = {[SAME_LINE_BRACKET] = true};
  ScannerState state = {.function_mode = MODULE_CONTEXT};
  TestInput input = input_for("/[/[/[;\nconst after = 1;");
  assert(!scan(&state, &input.lexer, regexp));
  input = input_for("/[/[/[;\nconst after = 1;");
  assert(scan(&state, &input.lexer, recovery));
  assert(input.lexer.result_symbol == DIVIDE && input.end == 1);
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  const char *rest[] = {"/[/[;\nconst after = 1;", "/[;\nconst after = 1;"};
  for (size_t i = 0; i < LENGTH(rest); ++i) {
    input = input_for("[/");
    assert(scan(&state, &input.lexer, bracket));
    assert(input.lexer.result_symbol == SAME_LINE_BRACKET && input.end == 1);
    unsigned length = serialize(&state, buffer);
    deserialize(&state, buffer, length);
    input = input_for(rest[i]);
    assert(!scan(&state, &input.lexer, regexp));
    assert(input.position == 2);
    input = input_for(rest[i]);
    assert(scan(&state, &input.lexer, recovery));
    assert(
      input.lexer.result_symbol == DIVIDE &&
      input.position == 1 &&
      input.end == 1
    );
  }
  assert(serialize(&state, buffer) == 0);
}

static void function_type_lookahead_leaves_the_opening_parenthesis(void) {
  const bool valid[TOKEN_COUNT] = {[FUNCTION_TYPE_START] = true};
  static const struct {
    const char *text;
    bool function;
  } cases[] = {
    {"(name)/*\n*/=>", true},
    {"(name)", false},
    {"(true)=>", false},
    {"({p: [x]}) =>", true},
    {"({p: [x[]]}) =>", false},
    {"({p:", false}
  };
  ScannerState *scanner = tree_sitter_typescript_external_scanner_create();
  for (size_t i = 0; i < LENGTH(cases); ++i) {
    TestInput input = input_for(cases[i].text);
    assert(scan(scanner, &input.lexer, valid) == cases[i].function);
    if (cases[i].function) {
      assert(input.lexer.result_symbol == FUNCTION_TYPE_START);
      assert(input.end == 0);
    }
  }
  tree_sitter_typescript_external_scanner_destroy(scanner);
}

static void test_hex_lookahead_marks_only_the_prefix(void) {
  const bool valid[TOKEN_COUNT] = {
    [SIMPLE_ESCAPE] = true,
    [STRING_HEX_START] = true
  };
  ScannerState state = {0};
  TestInput input = input_for("\\x41");
  assert(scan(&state, &input.lexer, valid));
  assert(
    input.lexer.result_symbol == STRING_HEX_START &&
    input.end == 2 &&
    input.position == 4
  );
}

static void block_comment_lookahead_preserves_the_line_break(void) {
  ScannerState state = {0}, restored = {0};
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  const bool valid[TOKEN_COUNT] = {[BLOCK_COMMENT_START] = true};
  TestInput input = input_for("/*\n*/x");
  assert(scan(&state, &input.lexer, valid));
  assert(input.end == 2 && input.position == 5);
  unsigned length = serialize(&state, buffer);
  deserialize(&restored, buffer, length);
  assert(restored.after_line_break);
}

static void regexp_flags_use_ecmascript_identifier_parts(void) {
  assert(identifier_kind(0x0558) == 0);
  assert(regexp_flag_character(0x0558));
  assert(regexp_flag_character(0x05c8));
  assert(!regexp_flag_character(0x05ca));
  assert(regexp_flag_character('$'));
  assert(!regexp_flag_character('/'));
}

int main(void) {
  regexp_flags_use_ecmascript_identifier_parts();
  block_comment_lookahead_preserves_the_line_break();
  test_hex_lookahead_marks_only_the_prefix();
  function_and_regexp_context_survive_serialization();
  looking_ahead_marks_only_the_opening_angle();
  comparison_lookahead_reserves_the_inner_type_arguments();
  overlapping_regexp_classes_mark_only_the_opening_slash();
  recovery_reuses_the_unterminated_class_lookahead();
  function_type_lookahead_leaves_the_opening_parenthesis();
  return 0;
}
