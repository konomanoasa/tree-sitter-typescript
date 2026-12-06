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
  assert(restored.function_mode == ASYNC_FUNCTION);
  assert(serialize(&restored, buffer) == 0);
}

int main(void) {
  function_and_regexp_context_survive_serialization();
  return 0;
}
