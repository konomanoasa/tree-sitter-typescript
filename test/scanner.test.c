#include <assert.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static size_t available_allocations = SIZE_MAX;
static size_t live_allocations;

static void *limited_realloc(void *pointer, size_t size) {
  if (!available_allocations) return NULL;
  available_allocations--;
  void *result = realloc(pointer, size);
  assert(result);
  live_allocations += !pointer;
  return result;
}

static void *limited_malloc(size_t size) {
  return limited_realloc(NULL, size);
}

static void *limited_calloc(size_t count, size_t size) {
  void *result = limited_malloc(count * size);
  return result ? memset(result, 0, count * size) : NULL;
}

static void counted_free(void *pointer) {
  live_allocations -= pointer != NULL;
  free(pointer);
}

#ifdef TREE_SITTER_REUSE_ALLOCATOR
void *(*ts_current_malloc)(size_t) = limited_malloc;
void *(*ts_current_calloc)(size_t, size_t) = limited_calloc;
void *(*ts_current_realloc)(void *, size_t) = limited_realloc;
void (*ts_current_free)(void *) = counted_free;
#else
#define ts_malloc limited_malloc
#define ts_calloc limited_calloc
#define ts_realloc limited_realloc
#define ts_free counted_free
#endif

#include "../src/scanner.c"

static void function_and_regexp_context_survive_serialization(void) {
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  ScannerState state = {
    .function_mode = GENERATOR_FUNCTION,
    .after_line_break = true,
    .async_declaration = true,
    .ambient = AMBIENT_OPERANDS,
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
  assert(restored.async_declaration);
  assert(restored.ambient == AMBIENT_OPERANDS);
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
    [DOUBLE_ANGLE_START] = true,
    [COMMITTED_TYPE_ANGLE] = true,
    [COMMITTED_DOUBLE_ANGLE] = true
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
    {"<keyof /* gap */ T>`tag`", COMMITTED_TYPE_ANGLE},
    {"<keyof>(x)", LESS_THAN},
    {"<keyof || T>(x)", LESS_THAN},
    {"<infer>(x)", LESS_THAN},
    {"<\\u0069nfer[T]>(x)", COMMITTED_TYPE_ANGLE},
    {"<A<B>, C>/*\n*/x", COMMITTED_TYPE_ANGLE},
    {"<A<B<C, D[K][]>>>(x)", COMMITTED_TYPE_ANGLE},
    {"<A, B, C, D>(x)", COMMITTED_TYPE_ANGLE},
    {"<A<B>, C> x", LESS_THAN},
    {"<A, B, C, D, E + F>\nx", LESS_THAN},
    {"<A<B", LESS_THAN},
    {"<<T>> x", DOUBLE_ANGLE_START},
    {"<<T>>(x)", DOUBLE_ANGLE_START},
    {"<<T>(x) + y>(z)", DOUBLE_ANGLE_START},
    {"<<T>(x) => U>/*\n*/z", COMMITTED_DOUBLE_ANGLE},
    {"<<T extends F<U>>() => V>(z)", COMMITTED_DOUBLE_ANGLE},
    {"<new C.D>\nx", LESS_THAN},
    {"<new () => C<T>>\nx", COMMITTED_TYPE_ANGLE}
  };
  ScannerState *scanner = tree_sitter_typescript_external_scanner_create();
  for (size_t i = 0; i < LENGTH(cases); ++i) {
    deserialize(scanner, NULL, 0);
    TestInput input = input_for(cases[i].text);
    assert(scan(scanner, &input.lexer, valid));
    assert(input.lexer.result_symbol == cases[i].token);
    assert(input.end == 1);
  }
  tree_sitter_typescript_external_scanner_destroy(scanner);
}

static void unclosed_angles_do_not_start_a_type_argument_list(void) {
  const bool angle[TOKEN_COUNT] = {
    [LESS_THAN] = true,
    [COMMITTED_TYPE_ANGLE] = true
  };
  const bool argument[TOKEN_COUNT] = {[TYPE_ARGUMENT_START] = true};
  const char *cases[] = {
    "<f<",
    "<f<;",
    "<f<)",
    "<f<<;",
    "<f<f< <T>(x);",
    "<f<f<T, U[K]> /* > */;",
    "<f, a.b<f,\na<f]>(x);"
  };
  ScannerState *scanner = tree_sitter_typescript_external_scanner_create();
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  for (size_t i = 0; i < LENGTH(cases); ++i) {
    deserialize(scanner, NULL, 0);
    TestInput input = input_for(cases[i]);
    assert(scan(scanner, &input.lexer, angle));
    assert(input.lexer.result_symbol == LESS_THAN && input.end == 1);
    unsigned length = serialize(scanner, buffer);
    deserialize(scanner, buffer, length);
    input = input_for(cases[i] + input.end);
    assert(!scan(scanner, &input.lexer, argument));
  }
  tree_sitter_typescript_external_scanner_destroy(scanner);
}

static void long_type_arguments_need_a_closing_angle_in_their_brackets(void) {
  const bool angle[TOKEN_COUNT] = {
    [LESS_THAN] = true,
    [COMMITTED_TYPE_ANGLE] = true
  };
  const struct {
    const char *text;
    enum Token expected;
  } cases[] = {
    {"<1 | a << 2 | b << 3 | c << 4 | d << 5 | e << 6 | f << 7 | g << 8; h > (i);",
      LESS_THAN},
    {"<1, a < 2, () => a < 3, [a < 4, a < 5], { b: a < 6 }, a < 7, a < 8] > (b);",
      LESS_THAN},
    {"<{ a: T; b: (c: U) => V; d: [W, X]; e: Y | Z; f: A & B; g: C; h: D }>(x);",
      COMMITTED_TYPE_ANGLE},
    {"<'>', a < `>${b}`, a < c<d>, a < /* > */ 3, a < 4, a < 5, a < 6, a < 7] > (b);",
      LESS_THAN},
    {"<{ [a < b]: ']' } | `)${T<U>}` | \"}\" | ((c: V) => W /* ; */) | X<Y<Z>> | D>(x);",
      COMMITTED_TYPE_ANGLE}
  };
  ScannerState *scanner = tree_sitter_typescript_external_scanner_create();
  for (size_t i = 0; i < LENGTH(cases); ++i) {
    deserialize(scanner, NULL, 0);
    TestInput input = input_for(cases[i].text);
    assert(scan(scanner, &input.lexer, angle));
    assert(input.lexer.result_symbol == cases[i].expected && input.end == 1);
  }
  tree_sitter_typescript_external_scanner_destroy(scanner);
}

static void lookaheads_in_deeply_nested_types_stay_bounded(void) {
  static const char level[] = "[infer A extends ";
  const size_t width = sizeof(level) - 1, levels = 8000;
  char *text = malloc(width * levels + 1);
  assert(text);
  for (size_t i = 0; i < levels; ++i) memcpy(text + i * width, level, width);
  text[width * levels] = '\0';
  const bool valid[TOKEN_COUNT] =
    {[INFER_END] = true, [CONDITIONAL_EXTENDS] = true, [NO_END] = true};
  ScannerState *scanner = tree_sitter_typescript_external_scanner_create();
  TestInput input = input_for(text + strlen("[infer A"));
  assert(scan(scanner, &input.lexer, valid));
  assert(input.lexer.result_symbol == NO_END && input.end == 0);
  tree_sitter_typescript_external_scanner_destroy(scanner);
  free(text);
}

static void comparison_lookahead_reserves_the_inner_type_arguments(void) {
  bool valid[TOKEN_COUNT] = {[LESS_THAN] = true};
  ScannerState *scanner = tree_sitter_typescript_external_scanner_create();
  TestInput input = input_for("<A.C /* < */ <B<D<E>(x);");
  assert(scan(scanner, &input.lexer, valid));
  assert(input.end == 1 && input.lexer.result_symbol == LESS_THAN);

  valid[COMMITTED_TYPE_ANGLE] = true;
  const char *rest[] = {"<B<D<E>(x);", "<D<E>(x);"};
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

static void lookahead_releases_its_memory_after_any_failed_allocation(void) {
  const bool valid[TOKEN_COUNT] = {
    [LESS_THAN] = true,
    [COMMITTED_TYPE_ANGLE] = true
  };
  const size_t limit = 100;
  bool committed = false;
  for (size_t count = 0; count < limit && !committed; ++count) {
    available_allocations = count;
    ScannerState *scanner = tree_sitter_typescript_external_scanner_create();
    TestInput input =
      input_for("<(a, b?: [c, D<E>[]]) => x is {f: (g | h)[]}>(i)");
    committed = scan(scanner, &input.lexer, valid) &&
      input.lexer.result_symbol == COMMITTED_TYPE_ANGLE;
    tree_sitter_typescript_external_scanner_destroy(scanner);
    assert(live_allocations == 0);
  }
  assert(committed);
  available_allocations = SIZE_MAX;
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

static void names_read_past_a_following_multibyte_character(void) {
  static const struct {
    enum Token token;
    enum RegexpMode mode;
  } names[] = {
    {IDENTIFIER_TEXT, JAVASCRIPT},
    {RX_NAME_START, REGEXP_U},
    {RX_NAME_PART, REGEXP_U}
  };
  for (size_t i = 0; i < LENGTH(names); ++i) {
    bool valid[TOKEN_COUNT] = {0};
    valid[names[i].token] = true;
    ScannerState state = {.regexp.mode = (unsigned char)names[i].mode};
    TestInput input = input_for("a\xa0x");
    assert(scan(&state, &input.lexer, valid));
    assert(
      input.lexer.result_symbol == names[i].token &&
      input.end == 1 &&
      input.position == 2
    );
  }
}

static void block_comment_lookahead_preserves_the_line_break(void) {
  ScannerState state = {0}, restored = {0};
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  const bool valid[TOKEN_COUNT] = {[BLOCK_COMMENT_START] = true};
  TestInput input = input_for("/*\n*/x");
  assert(scan(&state, &input.lexer, valid));
  assert(input.end == 2 && input.position == 6);
  unsigned length = serialize(&state, buffer);
  deserialize(&restored, buffer, length);
  assert(restored.after_line_break);
}

static void
only_the_first_adjacent_comment_reads_the_token_after_the_run(void) {
  ScannerState state = {0}, restored = {0};
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  const bool valid[TOKEN_COUNT] = {[BLOCK_COMMENT_START] = true};
  TestInput first = input_for("/**//**//**/ab");
  assert(scan(&state, &first.lexer, valid));
  assert(first.end == 2 && first.position == 14);
  unsigned length = serialize(&state, buffer);
  deserialize(&restored, buffer, length);
  TestInput second = input_for("/**//**/ab");
  assert(scan(&restored, &second.lexer, valid));
  assert(second.end == 2 && second.position == 5);
}

static void regexp_names_and_flags_use_ecmascript_identifier_characters(void) {
  assert(identifier_kind(0x0558) == 0);
  assert(regexp_identifier_kind(0x0558) == 2);
  assert(regexp_identifier_kind(0x05c8) == 1);
  assert(regexp_identifier_kind(0x05ca) == 0);
  assert(regexp_identifier_kind('$') == 2);
  assert(regexp_identifier_kind('/') == 0);
}

int main(void) {
  regexp_names_and_flags_use_ecmascript_identifier_characters();
  block_comment_lookahead_preserves_the_line_break();
  only_the_first_adjacent_comment_reads_the_token_after_the_run();
  test_hex_lookahead_marks_only_the_prefix();
  names_read_past_a_following_multibyte_character();
  function_and_regexp_context_survive_serialization();
  looking_ahead_marks_only_the_opening_angle();
  unclosed_angles_do_not_start_a_type_argument_list();
  long_type_arguments_need_a_closing_angle_in_their_brackets();
  lookaheads_in_deeply_nested_types_stay_bounded();
  comparison_lookahead_reserves_the_inner_type_arguments();
  overlapping_regexp_classes_mark_only_the_opening_slash();
  recovery_reuses_the_unterminated_class_lookahead();
  function_type_lookahead_leaves_the_opening_parenthesis();
  lookahead_releases_its_memory_after_any_failed_allocation();
  return 0;
}
