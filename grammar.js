import { regexp, typescript } from "./unicode/characters.js";
import { characterClass } from "./unicode/ranges.js";

const reservedWords = [
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "new",
  "null",
  "return",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
];

const contextualNames = [
  "of",
  "type",
  "as",
  "from",
  "defer",
  "source",
  "get",
  "set",
  "static",
  "accessor",
  "abstract",
  "override",
  "declare",
  "public",
  "private",
  "protected",
];

const qualifiedTypeKeywords = [
  "any",
  "unknown",
  "never",
  "object",
  "string",
  "number",
  "bigint",
  "boolean",
  "symbol",
  "undefined",
];

const leadingTypeParameterModifiers = [
  "abstract",
  "accessor",
  "async",
  "const",
  "declare",
  "out",
  "override",
  "private",
  "protected",
  "public",
  "static",
];

const typeMemberModifiers = [
  ...leadingTypeParameterModifiers.filter((word) => word !== "const"),
  "export",
  "in",
  "readonly",
];

function genericType($, name) {
  return prec.dynamic(
    1,
    seq(
      field("name", name),
      field(
        "type_arguments",
        alias($._attached_type_arguments, $.type_arguments),
      ),
    ),
  );
}

function separated(rule, separator) {
  return seq(rule, repeat(seq(separator ?? ",", rule)));
}

function commaList(rule, separator) {
  return seq(separated(rule, separator), optional(","));
}

function boundedWord($, token) {
  return seq(token, $._word_boundary);
}

const word = new RegExp(
  `${characterClass(typescript.start)}${characterClass(typescript.continuation)}*`,
  "u",
);

function regexpIdentifierCharacters(ranges) {
  return new RustRegex(
    String.raw`[${characterClass(ranges)}&&[\u{0}-\u{ffff}]]`,
  );
}

function digitRules(name, base = name) {
  const first = `_${name}_run`;
  const rest = `_${base}_run`;
  const digits = `${base}_digits`;
  const separated = `_separated_${name}`;
  return {
    [`_${name}_digits`]: ($) =>
      choice(alias($[first], $[digits]), alias($[separated], $[digits])),
    [separated]: ($) =>
      seq(
        field("group", alias($[first], $.digit_group)),
        repeat1(
          seq(
            alias($._numeric_separator, "_"),
            field("group", alias($[rest], $.digit_group)),
          ),
        ),
      ),
  };
}

function unicodeEscapeBody($) {
  return choice(
    field("value", $.hex4_digits),
    seq(
      token.immediate("{"),
      field("value", $.code_point),
      token.immediate("}"),
    ),
  );
}

function quoted($, quote, content) {
  return seq(
    quote,
    repeat(choice(alias(content, $.string_content), $._escape)),
    token.immediate(quote),
  );
}

const lexical = {
  _numeric_literal: ($) => choice($.number, $.bigint),
  number: ($) =>
    choice(
      seq($._decimal_integer, $._decimal_integer_end),
      seq($._radix_integer, $._radix_integer_end),
      boundedWord(
        $,
        choice(
          seq($._decimal_integer, $.exponent_part),
          seq($._decimal_fraction, optional($.exponent_part)),
        ),
      ),
    ),
  bigint: ($) =>
    choice(
      boundedWord($, seq($._decimal_integer, alias($._bigint_suffix, "n"))),
      seq($._radix_integer, alias($._bigint_suffix, "n")),
    ),
  _decimal_integer: ($) =>
    choice(alias("0", $.decimal_digits), $._nonzero_digits),
  _decimal_fraction: ($) =>
    choice(
      seq(
        $._decimal_integer,
        token.immediate("."),
        optional($._decimal_digits),
      ),
      seq(".", $._decimal_digits),
    ),
  exponent_part: ($) =>
    seq(
      choice(alias($._exponent_lower, "e"), alias($._exponent_upper, "E")),
      optional(choice(token.immediate("+"), token.immediate("-"))),
      $._decimal_digits,
    ),
  _nonzero_run: () => /[1-9][0-9]*/,
  ...digitRules("nonzero", "decimal"),
  ...digitRules("decimal"),
  ...digitRules("hex"),
  ...digitRules("octal"),
  ...digitRules("binary"),
  _radix_integer: ($) =>
    choice(
      seq(choice("0x", "0X"), $._hex_digits),
      seq(choice("0o", "0O"), $._octal_digits),
      seq(choice("0b", "0B"), $._binary_digits),
    ),
  _escape: ($) =>
    choice(alias($._simple_escape, $.escape_sequence), $.escape_sequence),
  hex2_digits: () => token.immediate(/[0-9a-fA-F]{2}/),
  escape_sequence: ($) =>
    choice(
      seq(alias($._string_hex_start, "\\x"), field("value", $.hex2_digits)),
      seq(alias($._string_unicode_start, "\\u"), unicodeEscapeBody($)),
    ),
  boolean: () => choice("true", "false"),
  null: () => "null",
  string: ($) =>
    choice(quoted($, '"', $._double_string), quoted($, "'", $._single_string)),
};

const regexpExternals = ($) => [
  $._decimal_start,
  $._octal_start,
  $._identity_source,
  $._null_zero,
  $._hex_start,
  $._unicode_fixed_start,
  $._unicode_pair_start,
  $._unicode_lead_start,
  $._unicode_trail_start,
  $._unicode_non_surrogate_start,
  $._unicode_code_point_start,
  $._control_start,
  $._class_control_start,
  $._named_reference_start,
  $._literal_backslash,
  $._class_literal_backslash,
  $._literal_open_brace,
  $._quantifier_open,
  $._class_set_raw_character,
  $._class_intersection,
  $._class_subtraction,
  $._class_negation,
  $._unicode_pair_separator,
];

function alternation(member) {
  return choice(
    member,
    seq(optional(member), repeat1(seq("|", optional(member)))),
  );
}

function classRange(start, end) {
  return seq(field("start", start), field("operator", "-"), field("end", end));
}

function bracedQuantifier($) {
  return seq(
    field("opening", alias($._quantifier_open, "{")),
    choice(
      field("count", $.decimal_digits),
      seq(
        field("minimum", $.decimal_digits),
        ",",
        optional(field("maximum", $.decimal_digits)),
      ),
    ),
    field("closing", "}"),
  );
}

function unicodeEscape($) {
  return choice(
    seq(
      alias($._unicode_pair_start, "\\u"),
      field("digits", $.hex_lead_surrogate),
      alias($._unicode_pair_separator, "\\u"),
      field("digits", $.hex_trail_surrogate),
    ),
    seq(
      alias($._unicode_lead_start, "\\u"),
      field("digits", $.hex_lead_surrogate),
    ),
    seq(
      alias($._unicode_trail_start, "\\u"),
      field("digits", $.hex_trail_surrogate),
    ),
    seq(
      alias($._unicode_non_surrogate_start, "\\u"),
      field("digits", $.hex_non_surrogate),
    ),
    seq(
      alias($._unicode_code_point_start, "\\u"),
      field("opening", "{"),
      field("digits", $.code_point),
      field("closing", "}"),
    ),
  );
}

function lookaround($, operators) {
  return seq(
    field("opening", "("),
    "?",
    operators,
    optional(field("body", $.disjunction)),
    field("closing", ")"),
  );
}

function classRangesRules(unicode) {
  return {
    nonempty_class_ranges: ($) =>
      choice(
        seq(repeat1($._class_range), optional($._class_tail)),
        $._class_tail,
      ),
    _class_range: ($) => classRange($.class_atom, $.class_atom),
    _class_tail: ($) =>
      seq($.class_atom, optional($.nonempty_class_ranges_no_dash)),
    nonempty_class_ranges_no_dash: ($) =>
      seq(
        repeat($.class_atom_no_dash),
        choice(
          $.class_atom,
          seq(
            classRange($.class_atom_no_dash, $.class_atom),
            optional($.nonempty_class_ranges),
          ),
        ),
      ),
    class_atom: ($) => choice("-", $.class_atom_no_dash),
    class_atom_no_dash: ($) =>
      choice(
        alias(
          new RustRegex(String.raw`[\x01-\u{ffff}&&[^\r\n\u2028\u2029\\\]-]]`),
          $.public_source_character,
        ),
        alias($._rx_nul, $.public_source_character),
        alias($._rx_supplementary, $.public_source_character),
        $.class_escape,
        ...(!unicode ? [alias($._class_literal_backslash, "\\")] : []),
      ),
    class_escape: ($) =>
      choice(
        "\\b",
        $.character_class_escape,
        $.character_escape,
        ...(unicode
          ? ["\\-"]
          : [
              seq(alias($._class_control_start, "\\c"), $.class_control_letter),
            ]),
      ),
    ...(!unicode ? { class_control_letter: () => /[0-9_]/ } : {}),
  };
}

function classSetRules() {
  return {
    class_set_expression: ($) =>
      choice($.class_union, $.class_intersection, $.class_subtraction),
    class_union: ($) => repeat1(choice($.class_set_range, $.class_set_operand)),
    class_intersection: ($) =>
      seq(
        field("left", $.class_set_operand),
        repeat1(
          seq(
            alias($._class_intersection, "&&"),
            field("right", $.class_set_operand),
          ),
        ),
      ),
    class_subtraction: ($) =>
      seq(
        field("left", $.class_set_operand),
        repeat1(
          seq(
            alias($._class_subtraction, "--"),
            field("right", $.class_set_operand),
          ),
        ),
      ),
    class_set_range: ($) =>
      classRange($.class_set_character, $.class_set_character),
    class_set_operand: ($) =>
      choice($.nested_class, $.class_string_disjunction, $.class_set_character),
    nested_class: ($) =>
      choice(
        seq(
          field("opening", "["),
          optional(alias($._class_negation, "^")),
          optional($.class_set_expression),
          field("closing", "]"),
        ),
        $.character_class_escape,
      ),
    class_string_disjunction: ($) =>
      seq(
        "\\q",
        field("opening", "{"),
        optional($.class_string_disjunction_contents),
        field("closing", "}"),
      ),
    class_string_disjunction_contents: ($) =>
      alternation($.non_empty_class_string),
    non_empty_class_string: ($) => repeat1($.class_set_character),
    class_set_character: ($) =>
      choice(
        alias($._class_set_raw_character, $.public_source_character),
        $.character_escape,
        $.class_set_reserved_punctuator,
        "\\b",
      ),
    class_set_reserved_punctuator: () => /\\[&\-!#%,:;<=>@`~]/,
  };
}

const regexpNumericRules = {
  quantifier: ($) => seq($.quantifier_prefix, optional(field("modifier", "?"))),
  quantifier_prefix: ($) =>
    choice(field("operator", choice("*", "+", "?")), bracedQuantifier($)),
  decimal_digits: () => /[0-9]+/,
  decimal_escape: ($) =>
    seq(alias($._decimal_start, "\\"), field("group", $.decimal_digits)),
  hex_escape_sequence: ($) =>
    seq(
      alias($._hex_start, "\\x"),
      field("digits", alias(/[0-9A-Fa-f]{2}/, $.public_hex_digits)),
    ),
};

function regexpUnicodeEscapeRules(unicode) {
  return {
    reg_exp_unicode_escape_sequence: ($) =>
      unicode
        ? unicodeEscape($)
        : seq(
            alias($._unicode_fixed_start, "\\u"),
            field("digits", $.hex4_digits),
          ),
    hex_lead_surrogate: ($) => $.hex4_digits,
    hex_trail_surrogate: ($) => $.hex4_digits,
    hex_non_surrogate: ($) => $.hex4_digits,
    hex4_digits: () => /[0-9A-Fa-f]{4}/,
    code_point: ($) => $.hex_digits,
    hex_digits: () => /[0-9A-Fa-f]+/,
    ...(unicode
      ? {
          unicode_property_value_expression: ($) =>
            choice(
              seq(
                field("name", $.unicode_property_name),
                "=",
                $.unicode_property_value,
              ),
              $.lone_unicode_property_name_or_value,
            ),
          _property_word: () => /[A-Za-z_]+/,
          _property_with_digits: () => /[A-Za-z_]*[0-9][A-Za-z_0-9]*/,
          unicode_property_name: ($) => $._property_word,
          unicode_property_value: ($) =>
            choice($._property_word, $._property_with_digits),
          lone_unicode_property_name_or_value: ($) =>
            choice($._property_word, $._property_with_digits),
        }
      : {}),
  };
}

const ordinaryRegexpEscapes = regexpUnicodeEscapeRules(false);
const unicodeRegexpEscapes = regexpUnicodeEscapeRules(true);

function definitions(mode) {
  const unicode = mode !== "ordinary";
  const sets = mode === "v";
  const atomName = unicode ? "atom" : "extended_atom";
  const patternCharacterName = unicode
    ? "pattern_character"
    : "extended_pattern_character";
  return {
    pattern: ($) => field("body", $.disjunction),
    disjunction: ($) => alternation($.alternative),
    alternative: ($) => (unicode ? $._alternative : repeat1($.term)),
    ...(unicode
      ? {
          _alternative: ($) => choice($.term, seq($._alternative, $.term)),
        }
      : {}),
    term: ($) =>
      choice(
        $.assertion,
        prec.right(
          seq(
            field("operand", $[atomName]),
            optional(field("quantifier", $.quantifier)),
          ),
        ),
        ...(!unicode
          ? [
              prec(
                1,
                seq(
                  field("operand", $.quantifiable_assertion),
                  field("quantifier", $.quantifier),
                ),
              ),
            ]
          : []),
      ),
    assertion: ($) =>
      choice(
        "^",
        "$",
        "\\b",
        "\\B",
        unicode ? lookaround($, choice("=", "!")) : $.quantifiable_assertion,
        lookaround($, choice("<=", "<!")),
      ),
    ...(!unicode
      ? { quantifiable_assertion: ($) => lookaround($, choice("=", "!")) }
      : {}),
    [atomName]: ($) =>
      choice(
        $[patternCharacterName],
        ".",
        $.atom_escape,
        $.character_class,
        seq(
          field("opening", "("),
          optional($.group_specifier),
          optional(field("body", $.disjunction)),
          field("closing", ")"),
        ),
        seq(
          field("opening", "("),
          "?",
          optional(field("enable", $.regular_expression_modifiers)),
          optional(
            seq(
              "-",
              optional(field("disable", $.regular_expression_modifiers)),
            ),
          ),
          ":",
          optional(field("body", $.disjunction)),
          field("closing", ")"),
        ),
        ...(!unicode
          ? [alias($._literal_backslash, "\\"), $.invalid_braced_quantifier]
          : []),
      ),
    ...(!unicode ? { invalid_braced_quantifier: bracedQuantifier } : {}),
    [patternCharacterName]: ($) =>
      choice(
        alias(
          new RustRegex(
            unicode
              ? String.raw`[\x01-\u{ffff}&&[^/\r\n\u2028\u2029$()*+.?\[\]^{|}\\]]`
              : String.raw`[\x01-\u{ffff}&&[^/\r\n\u2028\u2029$()*+.?\[^{|\\]]`,
          ),
          $.public_source_character,
        ),
        alias($._rx_nul, $.public_source_character),
        alias($._rx_supplementary, $.public_source_character),
        ...(!unicode
          ? [alias($._literal_open_brace, $.public_source_character)]
          : []),
      ),
    group_specifier: ($) => seq("?", $.group_name),
    group_name: ($) =>
      seq(
        field("opening", "<"),
        field("name", $.reg_exp_identifier_name),
        field("closing", ">"),
      ),
    reg_exp_identifier_name: ($) =>
      choice(
        $.identifier_text,
        seq(
          optional($.identifier_text),
          repeat1(
            seq(
              unicode
                ? $.reg_exp_unicode_escape_sequence
                : alias(
                    $._identifier_unicode_escape_sequence,
                    $.public_reg_exp_unicode_escape_sequence,
                  ),
              optional(
                alias($._identifier_part_text, $.public_identifier_text),
              ),
            ),
          ),
        ),
      ),
    identifier_text: ($) =>
      seq(
        choice($._identifier_start, $._rx_supplementary),
        optional($._identifier_part_text),
      ),
    _identifier_start: () => regexpIdentifierCharacters(regexp.start),
    _identifier_part_text: ($) =>
      repeat1(
        choice(
          token(repeat1(regexpIdentifierCharacters(regexp.continuation))),
          $._rx_supplementary,
        ),
      ),
    regular_expression_modifiers: () => /[ims]+/,
    ...regexpNumericRules,
    ...(unicode ? unicodeRegexpEscapes : ordinaryRegexpEscapes),
    atom_escape: ($) =>
      choice(
        $.decimal_escape,
        $.character_class_escape,
        $.character_escape,
        seq(alias($._named_reference_start, "\\k"), $.group_name),
      ),
    character_escape: ($) =>
      choice(
        $.control_escape,
        seq(alias($._control_start, "\\c"), $.ascii_letter),
        alias($._null_zero, "\\0"),
        $.hex_escape_sequence,
        $.reg_exp_unicode_escape_sequence,
        $.identity_escape,
        ...(!unicode ? [$.legacy_octal_escape_sequence] : []),
      ),
    control_escape: () => /\\[fnrtv]/,
    ascii_letter: () => /[A-Za-z]/,
    ...(!unicode ? { _identifier_unicode_escape_sequence: unicodeEscape } : {}),
    identity_escape: ($) =>
      unicode
        ? choice($.syntax_character, "\\/")
        : $.source_character_identity_escape,
    ...(unicode
      ? {
          syntax_character: () =>
            token(seq("\\", choice(..."^$\\.*+?()[]{}|"))),
        }
      : {}),
    ...(!unicode
      ? {
          source_character_identity_escape: ($) =>
            choice($._identity_source, /\\[89]/),
          legacy_octal_escape_sequence: ($) =>
            seq(alias($._octal_start, "\\"), field("digits", $.octal_digits)),
          octal_digits: () => /[0-3][0-7]{0,2}|[4-7][0-7]?/,
        }
      : {}),
    character_class_escape: ($) =>
      unicode
        ? choice(
            /\\[dDsSwW]/,
            seq(
              choice("\\p", "\\P"),
              field("opening", "{"),
              $.unicode_property_value_expression,
              field("closing", "}"),
            ),
          )
        : /\\[dDsSwW]/,
    character_class: ($) =>
      seq(
        field("opening", "["),
        optional(sets ? alias($._class_negation, "^") : "^"),
        optional(sets ? $.class_set_expression : $.nonempty_class_ranges),
        field("closing", "]"),
      ),
    ...(sets ? classSetRules() : classRangesRules(unicode)),
  };
}

const regexpModes = ["ordinary", "u", "v"];

function localName(mode, name) {
  if (Object.hasOwn(regexpNumericRules, name)) mode = "ordinary";
  else if (mode === "v" && Object.hasOwn(unicodeRegexpEscapes, name))
    mode = "u";
  return `_rx_${mode}_${name}`;
}

function symbols($, mode, rules) {
  return new Proxy(
    {},
    {
      get(_, name) {
        if (typeof name !== "string") return undefined;
        if (name.startsWith("public_")) return $[`regex_${name.slice(7)}`];
        if (!Object.hasOwn(rules, name)) return $[name];
        const local = $[localName(mode, name)];
        return name.startsWith("_") ? local : alias(local, $[`regex_${name}`]);
      },
    },
  );
}

function regexpConflicts($) {
  return [
    [$._rx_ordinary_nonempty_class_ranges_no_dash],
    [$._rx_u_nonempty_class_ranges_no_dash],
  ];
}

const regexpRules = {
  regex_literal: ($) =>
    choice(
      ...regexpModes.map((mode) =>
        seq(
          alias($[`_rx_open_${mode}`], "/"),
          field(
            "pattern",
            alias($[localName(mode, "pattern")], $.regex_pattern),
          ),
          choice(
            alias($._rx_close, "/"),
            seq(
              alias($._rx_close_with_flags, "/"),
              field("flags", $.regex_flags),
            ),
          ),
        ),
      ),
    ),
  regex_flags: () => token.immediate(/[dgimsuvy]+/),
};
for (const mode of regexpModes) {
  const rules = definitions(mode);
  for (const [name, build] of Object.entries(rules)) {
    const key = localName(mode, name);
    if (!Object.hasOwn(regexpRules, key))
      regexpRules[key] = ($) => build(symbols($, mode, rules));
  }
}

const modes = ["async", "ordinary", "generator", "async_generator"];
function functionKind(mode) {
  if (mode === "ordinary") return "function";
  return mode === "async" ? "async_function" : mode;
}

const trackingModes = modes.map((mode) => `track_${mode}`);
const outerModes = [...modes, "module", ...trackingModes];
const arrows = ["async", "ordinary"];

function functionTokens($) {
  return [
    ...outerModes.flatMap((outer) =>
      modes.map((mode) => $[`_open_${outer}_to_${mode}`]),
    ),
    ...outerModes.map((outer) => $[`_restore_${outer}`]),
    ...outerModes.flatMap((outer) =>
      modes.map((mode) => $[`_begin_${outer}_to_${mode}`]),
    ),
    $._module_class_start,
    $._begin_module_class,
    $._module_parameters_start,
    $._parameter_decorators_start,
    $._parameter_decorators_end,
    ...modes.map((mode) => $[`_computed_name_open_${mode}`]),
    $._await_property,
    $._end_concise,
    $._iteration_separator,
    $._contextual_identifier,
    $._await_reference,
    $._await_reference_end,
  ];
}

const functionBodies = {
  _formal_open: () => "(",
  _module_parameters: ($) => $._module_parameters_start,
  _plain_parameters: ($) => $._module_parameters_start,
  _block_tail: ($) => seq(repeat($._statement_list_item), "}"),
  _concise_expression: ($, end = $._end_concise) =>
    seq(field("body", $._expr), end),
};
for (const mode of modes) {
  const kind = functionKind(mode);
  functionBodies[`_${kind}_expression_head`] = ($) => functionHead($, mode);
  functionBodies[`${kind}_expression`] = ($) =>
    seq($[`_${kind}_expression_head`], block($, mode));
  for (const exported of [true, false]) {
    const prefix = exported ? "_exported" : "";
    for (const required of [true, false]) {
      const binding = required ? "named" : "optional";
      functionBodies[`${prefix}_${binding}_${kind}_declaration`] = ($) =>
        seq(
          functionHead($, mode, { exported, required, declaration: true }),
          choice(block($, mode), $._semicolon),
        );
    }
  }
  functionBodies[`_exported_parameters_${mode}`] = ($) =>
    scopedParameters($, mode, { exported: true });
  const parameterRule =
    mode === "ordinary" ? "formal_parameters" : `_parameters_${mode}`;
  functionBodies[parameterRule] = ($) => scopedParameters($, mode);
  functionBodies[`_signature_${mode}`] = ($) =>
    signature($, field("parameters", parameters($, mode)));
  functionBodies[`_block_${mode}`] = ($) =>
    choice(
      ...outerModes.map((outer) =>
        seq(
          alias($[`_open_${outer}_to_${mode}`], "{"),
          $._block_tail,
          $[`_restore_${outer}`],
        ),
      ),
    );
}
for (const mode of arrows) {
  functionBodies[`_arrow_parameters_${mode}`] = ($) =>
    scopedParameters($, mode, { arrow: true });
  functionBodies[`_concise_${mode}`] = ($) =>
    scopedExpression($, mode, $._concise_expression);
}

function scopedExpression($, mode, expression) {
  return choice(
    ...outerModes.map((outer) =>
      seq($[`_begin_${outer}_to_${mode}`], expression, $[`_restore_${outer}`]),
    ),
  );
}

function moduleBody($, mode, tail) {
  return choice(
    seq(alias($[`_open_module_to_${mode}`], "{"), tail, $._restore_module),
    seq("{", tail),
  );
}

function scopedParameters(
  $,
  mode,
  { arrow = false, accessor = false, exported = false } = {},
) {
  const tail = (outer) => {
    const awaitOutside = outer === "module" || outer.includes("async");
    const switchAwait = awaitOutside !== mode.includes("async");
    if (accessor)
      return switchAwait
        ? $._switched_accessor_parameter_tail
        : $._accessor_parameter_tail;
    return switchAwait ? $._switched_parameter_tail : $._parameter_tail;
  };
  const scopes = outerModes.map((outer) => {
    const begin = $[`_begin_${outer}_to_${mode}`];
    const restore = $[`_restore_${outer}`];
    if (outer !== "module" || exported) return seq(begin, tail(outer), restore);
    return choice(
      seq($._module_parameters, begin, tail("module"), restore),
      seq(
        $._plain_parameters,
        begin,
        $[`_restore_track_${mode}`],
        tail("track_ordinary"),
        restore,
      ),
    );
  });
  return seq(
    arrow
      ? choice($._formal_open, alias($._arrow_parameter_open, "("))
      : $._formal_open,
    $._paren_boundary,
    ...(arrow ? [$._arrow_parameters_start] : []),
    choice(...scopes),
  );
}

function typeSignatureParameters($, tail) {
  return seq(
    $._formal_open,
    $._paren_boundary,
    scopedExpression($, "ordinary", tail),
  );
}

function parameters($, mode) {
  return mode === "ordinary"
    ? $.formal_parameters
    : alias($[`_parameters_${mode}`], $.formal_parameters);
}

function arrowHead($, mode) {
  return choice(
    seq(
      field("parameters", $._value_identifier),
      alias(mode === "async" ? $._same_line_arrow : $._arrow, "=>"),
    ),
    seq(
      choice(
        seq(
          field(
            "type_parameters",
            alias($._arrow_type_parameters, $.type_parameters),
          ),
          field("parameters", parameters($, mode)),
        ),
        field(
          "parameters",
          alias($[`_arrow_parameters_${mode}`], $.formal_parameters),
        ),
      ),
      returnAnnotation($),
      alias($._arrow, "=>"),
    ),
  );
}

function block($, mode) {
  return field("body", alias($[`_block_${mode}`], $.statement_block));
}

const binaryOperators = [
  ["||", "??"],
  ["&&"],
  ["|"],
  ["^"],
  ["&"],
  ["==", "!=", "===", "!=="],
  ["<", "<=", ">", ">=", "in", "instanceof"],
  ["<<", ">>", ">>>"],
  ["+", "-"],
  ["*", "/", "%"],
];

function infix(left, operator, right) {
  return seq(
    field("left", left),
    field("operator", operator),
    field("right", right),
  );
}

function operator($, name) {
  if (name === "<") return alias($._less_than, "<");
  if (name === "<<") return alias($._left_shift, "<<");
  if (name === "+") return alias($._plus, "+");
  if (name === "-") return alias($._minus, "-");
  return name;
}

const decoratorContexts = new WeakSet();

function access(
  $,
  object,
  name = $._property_identifier,
  optionalChain = false,
) {
  const property = seq($._dotted_name_start, name);
  return seq(
    field("object", object),
    optionalChain
      ? seq(
          alias($._optional_chain_operator, "?."),
          choice(property, $._computed_access),
        )
      : choice(
          seq(".", property),
          ...(decoratorContexts.has($) ? [] : [$._computed_access]),
        ),
  );
}

function constructorTarget($, base) {
  return field("constructor", choice(base, $.super, $._super_constructor));
}

function tag($, base, optionalChain = false) {
  return seq(
    field("tag", base),
    ...(optionalChain ? [alias($._optional_chain_operator, "?.")] : []),
    optional(field("type_arguments", $.type_arguments)),
    field("template", alias($._tagged_template, $.template_string)),
  );
}

function nonNull($, base) {
  return seq(field("expression", base), alias($._non_null, "!"));
}

function instantiate($, base) {
  return prec.dynamic(
    1,
    seq(
      field("expression", base),
      field(
        "type_arguments",
        alias($._instantiation_type_arguments, $.type_arguments),
      ),
    ),
  );
}

function binaryExpression($, allowIn) {
  const levels = binaryOperators.map((names, index) => {
    const ops = names
      .filter((name) => allowIn || name !== "in")
      .map((name) => {
        const token = field("operator", operator($, name));
        return name === "in" || name === "instanceof"
          ? boundedWord($, token)
          : token;
      });
    return prec.left(
      index + 4,
      seq(
        field("left", $._binary),
        ops.length === 1 ? ops[0] : choice(...ops),
        field("right", $._binary),
      ),
    );
  });
  return choice(...levels);
}

function conditional($, consequence) {
  return prec.right(
    2,
    seq(
      field("condition", $._binary),
      $._conditional_start,
      "?",
      field("consequence", consequence),
      ":",
      field("alternative", $._expr),
    ),
  );
}

const expressions = {
  _expression: ($) => choice($._expr, $.sequence_expression),
  sequence_expression: ($) => seq($._expr, repeat1(seq(",", $._expr))),
  _literal_expression: ($) =>
    choice($._numeric_literal, $.string, $.boolean, $.null),
  _primary_expression: ($) =>
    choice(
      $._value_identifier,
      $._private_name,
      $._literal_expression,
      $.this,
      $.regex_literal,
      $.template_string,
      $.array,
      $.object,
      $.parenthesized_expression,
      $._function_expression,
      $.class_expression,
    ),
  _expr: ($) =>
    choice(
      $._binary,
      $.conditional_expression,
      $.assignment_expression,
      $.arrow_function,
      $.yield_expression,
    ),
  _binary: ($) =>
    choice(
      $._power_operand,
      $.binary_expression,
      $.as_expression,
      $.satisfies_expression,
    ),
  _power_operand: ($, nodes = $) =>
    choice($._unary, alias($._power, nodes.binary_expression)),
  _power: ($) => infix($._update, "**", $._power_operand),
  _unary: ($) =>
    choice($._update, $.type_assertion, $.unary_expression, $.await_expression),
  _update: ($) => choice($._left_hand_side, $.update_expression),
  _left_hand_side: ($) =>
    choice($._new, $._call, $._optional_chain, $._import_target),
  _new: ($, nodes = $) =>
    choice($._member, alias($._new_without_arguments, nodes.new_expression)),
  _member: ($, nodes = $) =>
    choice(
      $._primary_expression,
      alias($._super_access, nodes.member_expression),
      $.meta_property,
      $.new_expression,
      $.member_expression,
      $.tagged_template,
      $.non_null_expression,
      $.instantiation_expression,
    ),
  _call: ($, nodes = $) =>
    choice(
      $.call_expression,
      alias($._super_call, nodes.call_expression),
      alias($._phased_import, $.meta_property),
      $.import_call,
      alias($._call_member, nodes.member_expression),
      alias($._call_tag, nodes.tagged_template),
      alias($._call_non_null, nodes.non_null_expression),
      alias($._call_instantiation, nodes.instantiation_expression),
    ),
  _optional_chain: ($, nodes = $) =>
    choice($._chain_base, alias($._chain_non_null, nodes.non_null_expression)),
  _chain_base: ($, nodes = $) =>
    choice(
      alias($._optional_member, nodes.member_expression),
      alias($._optional_call, nodes.call_expression),
      alias($._chain_member, nodes.member_expression),
      alias($._chain_call, nodes.call_expression),
      alias($._chain_tag, nodes.tagged_template),
    ),
  _callable: ($) => choice($._member, $._call, $._optional_chain),
  _access_target: ($, nodes = $) =>
    choice(
      $.member_expression,
      alias($._super_access, nodes.member_expression),
      alias($._call_member, nodes.member_expression),
    ),
  _assertion_type: ($) =>
    choice($._type, "const", alias($._escaped_const, "const")),
  type_assertion: ($) =>
    prec.right(
      16,
      seq(
        $._single_open_angle,
        field("type", $._assertion_type),
        ">",
        field("expression", $._unary),
      ),
    ),
  as_expression: ($) =>
    prec.left(
      10,
      seq(
        field("expression", $._binary),
        alias($._as_operator, "as"),
        field("type", $._assertion_type),
      ),
    ),
  satisfies_expression: ($) =>
    prec.left(
      10,
      seq(
        field("expression", $._binary),
        alias($._satisfies_operator, "satisfies"),
        field("type", $._type),
      ),
    ),
  non_null_expression: ($) => nonNull($, $._member),
  _call_non_null: ($) => nonNull($, $._call),
  _chain_non_null: ($) => nonNull($, $._optional_chain),
  instantiation_expression: ($) => instantiate($, $._member),
  _call_instantiation: ($) =>
    instantiate($, choice($._call, $._optional_chain, $._import_target)),
  this: () => "this",
  super: () => "super",
  _super_access: ($) => access($, $.super),
  _super_call: ($) =>
    seq(field("function", $.super), field("arguments", $.arguments)),
  _left_shift: ($) => seq($._double_angle_start, $._angle),
  _left_shift_assign: ($) => seq($._double_angle_start, token.immediate(/<=/)),
  binary_expression: ($) => binaryExpression($, true),
  unary_expression: ($) =>
    prec.right(
      16,
      seq(
        field(
          "operator",
          choice(
            "delete",
            "void",
            "typeof",
            "!",
            "~",
            alias($._plus, "+"),
            alias($._minus, "-"),
          ),
        ),
        field("argument", $._unary),
      ),
    ),
  await_expression: ($) =>
    prec.right(16, seq("await", field("argument", $._unary))),
  yield_expression: ($) =>
    prec.right(
      1,
      seq(
        "yield",
        optional(
          seq($._restricted_operand, optional("*"), field("argument", $._expr)),
        ),
      ),
    ),
  update_expression: ($) => {
    const argument = field("argument", $._left_hand_side);
    return choice(
      seq(field("operator", choice("++", "--")), argument),
      seq(
        argument,
        field(
          "operator",
          choice(
            alias($._postfix_increment, "++"),
            alias($._postfix_decrement, "--"),
          ),
        ),
      ),
    );
  },
  assignment_expression: ($) =>
    choice(
      infix(
        $._left_hand_side,
        choice(
          "=",
          "+=",
          "-=",
          "*=",
          "/=",
          "%=",
          "**=",
          "&=",
          "|=",
          "^=",
          alias($._left_shift_assign, "<<="),
          ">>=",
          ">>>=",
          "&&=",
          "||=",
          "??=",
        ),
        $._expr,
      ),
      prec.dynamic(1, infix($._destructuring_target, "=", $._expr)),
    ),
  _simple_target: ($, nodes = $) =>
    choice(
      $._value_identifier,
      $._private_name,
      $._literal_expression,
      $.this,
      $.regex_literal,
      $.template_string,
      $.parenthesized_expression,
      $._function_expression,
      $.class_expression,
      $.meta_property,
      $.new_expression,
      alias($._new_without_arguments, nodes.new_expression),
      $.tagged_template,
      alias($._call_tag, nodes.tagged_template),
      $.instantiation_expression,
      alias($._call_instantiation, nodes.instantiation_expression),
      $.call_expression,
      alias($._super_call, nodes.call_expression),
      alias($._phased_import, $.meta_property),
      $.import_call,
      $._access_target,
      $.non_null_expression,
      alias($._call_non_null, nodes.non_null_expression),
      $._optional_chain,
    ),
  _destructuring_target: ($) =>
    choice($.assignment_array_pattern, $.assignment_object_pattern),
  _assignment_target: ($) => choice($._simple_target, $._destructuring_target),
  _asserted_target: ($) =>
    choice($.as_expression, $.satisfies_expression, $.type_assertion),
  _assignment_element: ($) =>
    choice($._assignment_target, $._asserted_target, $.assignment_default),
  assignment_default: ($) =>
    prec.dynamic(
      1,
      seq(field("left", $._assignment_target), "=", field("right", $._expr)),
    ),
  assignment_rest: ($) =>
    seq(
      "...",
      field("argument", choice($._assignment_target, $._asserted_target)),
    ),
  assignment_array_pattern: ($) =>
    seq(
      $._open_bracket,
      repeat(seq(optional($._assignment_element), ",")),
      optional(choice($._assignment_element, $.assignment_rest)),
      "]",
    ),
  assignment_object_pattern: ($) =>
    seq(
      "{",
      repeat(seq($._assignment_property, ",")),
      optional(
        choice(
          $._assignment_property,
          alias($._assignment_rest_property, $.assignment_rest),
        ),
      ),
      "}",
    ),
  _assignment_property: ($) => choice($._object_shorthand, $.assignment_pair),
  _shorthand_name: ($) =>
    choice(
      $._identifier,
      seq(
        $._module_await_start,
        choice(
          alias("await", $.identifier),
          alias($._escaped_contextual_name, $.identifier),
        ),
      ),
    ),
  _object_shorthand: ($) =>
    choice(
      $._shorthand_name,
      alias($._assignment_shorthand_default, $.shorthand_assignment_pattern),
    ),
  _assignment_shorthand_default: ($) =>
    seq(field("left", $._shorthand_name), "=", field("right", $._expr)),
  assignment_pair: ($) =>
    seq(
      field("name", $._property_name),
      ":",
      field("value", $._assignment_element),
    ),
  _assignment_rest_property: ($) =>
    seq("...", field("argument", choice($._simple_target, $._asserted_target))),
  conditional_expression: ($) => conditional($, $._expr),
  parenthesized_expression: ($) =>
    seq("(", $._paren_boundary, $._expression, ")"),
  _property_identifier: ($) =>
    choice($._public_property_identifier, field("property", $._private_name)),
  _public_property_identifier: ($) =>
    field("property", choice($._identifier_name, $._await_property_reference)),
  _await_property_reference: ($) =>
    seq(alias($._await_property, $.identifier), $._await_reference_end),
  _computed_access: ($) => seq($._open_computed_access, "]"),
  _open_computed_access: ($) =>
    seq($._open_bracket, field("property", $._expression)),
  member_expression: ($) => access($, $._member),
  _call_member: ($) => access($, $._call),
  _optional_member: ($) =>
    access($, $._callable, $._public_property_identifier, true),
  _chain_member: ($) =>
    access($, $._optional_chain, $._public_property_identifier),
  call_expression: ($) =>
    seq(field("function", choice($._member, $._call)), $._call_arguments),
  _optional_call: ($) =>
    seq(
      field("function", $._callable),
      alias($._optional_chain_operator, "?."),
      $._call_arguments,
    ),
  _chain_call: ($) =>
    seq(field("function", $._optional_chain), $._call_arguments),
  _call_arguments: ($) =>
    choice(
      field("arguments", $.arguments),
      prec.dynamic(
        2,
        seq(
          field("type_arguments", $.type_arguments),
          field("arguments", $.arguments),
        ),
      ),
    ),
  arguments: ($) => seq($._open_arguments, ")"),
  _open_arguments: ($) =>
    seq("(", $._paren_boundary, optional(commaList($._argument))),
  _argument: ($) => choice($._expr, $.spread_element),
  spread_element: ($) => seq("...", field("argument", $._expr)),
  _super_constructor: ($, nodes = $) =>
    choice(
      alias($._super_non_null, nodes.non_null_expression),
      alias($._super_tag, nodes.tagged_template),
      alias($._super_member, nodes.member_expression),
    ),
  _super_target: ($) => choice($.super, $._super_constructor),
  _super_non_null: ($) => nonNull($, choice($.super, $._super_constructor)),
  _super_tag: ($) => tag($, choice($.super, $._super_constructor)),
  _super_member: ($) => access($, $._super_constructor),
  new_expression: ($) =>
    seq("new", constructorTarget($, $._member), $._call_arguments),
  _new_without_arguments: ($) =>
    prec.right(
      choice(
        seq("new", field("constructor", choice($._new, $._super_target))),
        prec.dynamic(
          2,
          seq(
            "new",
            constructorTarget($, $._member),
            field(
              "type_arguments",
              alias($._instantiation_type_arguments, $.type_arguments),
            ),
          ),
        ),
      ),
    ),
  meta_property: ($) =>
    choice(
      seq(
        "new",
        ".",
        choice(
          "target",
          alias($._escaped_target, "target"),
          $._property_identifier,
        ),
      ),
      seq(
        "import",
        ".",
        choice("meta", alias($._escaped_meta, "meta"), $._property_identifier),
      ),
    ),
  _import_target: ($) => alias($._import_before_angle, "import"),
  _phased_import: () =>
    prec(1, seq("import", ".", field("phase", choice("defer", "source")))),
  import_call: ($) =>
    choice(
      prec(
        1,
        seq(choice("import", $._phased_import), $._import_call_arguments),
      ),
      prec.dynamic(
        2,
        seq(
          $._import_target,
          field("type_arguments", $.type_arguments),
          $._import_call_arguments,
        ),
      ),
    ),
  _import_call_arguments: ($) => seq("(", optional($._import_arguments), ")"),
  _import_arguments: ($) =>
    seq(
      field("source", $._argument),
      optional(
        seq(",", field("options", $._argument), repeat(seq(",", $._argument))),
      ),
      optional(","),
    ),
  array: ($) => seq($._open_array, "]"),
  _open_array: ($) =>
    seq(
      $._open_bracket,
      repeat(seq(optional($._argument), ",")),
      optional($._argument),
    ),
  object: ($) => seq($._open_object, "}"),
  _open_object: ($) =>
    seq(
      "{",
      optional(
        commaList(
          choice(
            $.property,
            $._object_shorthand,
            alias($._object_method, $.method_definition),
            $.spread_element,
          ),
        ),
      ),
    ),
  property: ($) =>
    seq(field("name", $._property_name), ":", field("value", $._expr)),
  _property_name: ($) =>
    choice(
      $._identifier_name,
      $.string,
      $._numeric_literal,
      $.computed_property_name,
    ),
  computed_property_name: ($) =>
    choice(
      seq($._open_bracket, $._expr, "]"),
      ...modes.map((mode) =>
        seq(
          alias($[`_computed_name_open_${mode}`], "["),
          $._expr,
          "]",
          $[`_restore_track_${mode}`],
        ),
      ),
    ),
  tagged_template: ($) => tag($, $._member),
  _call_tag: ($, nodes = $) =>
    tag(
      $,
      choice(
        $._call,
        alias($._chain_non_null, nodes.non_null_expression),
        $._import_target,
      ),
    ),
  _chain_tag: ($) => choice(tag($, $._chain_base), tag($, $._callable, true)),
  _tagged_template: ($) =>
    template($, choice($.template_substitution, invalidTemplateEscape($))),
  template_string: ($) => template($, $.template_substitution),
  template_substitution: ($) =>
    seq("$", token.immediate("{"), field("expression", $._expression), "}"),
};

function invalidTemplateEscape($) {
  return alias($._invalid_template_escape, $.invalid_escape_sequence);
}

function template($, ...alternatives) {
  const text = repeat(
    choice(alias($._template_chars, $.template_content), $._escape),
  );
  const tails = alternatives.map((part) => repeat1(seq(part, text)));
  return seq("`", text, optional(choice(...tails)), "`");
}

function contextName(context, name) {
  return `_${context}_${name.replace(/^_/, "")}`;
}

function expressionConflicts($) {
  const groups = [
    ["assignment_expression", "_assignment_target"],
    ["_update", "assignment_expression"],
    ["assignment_array_pattern", "_open_array"],
    ["_primary_expression", "_simple_target"],
    ["_member", "_simple_target"],
    ["_call", "_simple_target"],
    ["_new", "_simple_target"],
    ["_left_hand_side", "_simple_target"],
    ["_unary", "_asserted_target"],
    ["_binary", "_asserted_target"],
    ["instantiation_expression", "_new_without_arguments"],
    [
      "_new",
      "instantiation_expression",
      "new_expression",
      "_new_without_arguments",
      "tagged_template",
    ],
    ["_call", "_access_target"],
    ["_member", "_access_target"],
    ["_left_hand_side", "_call_instantiation", "call_expression", "_call_tag"],
    ["_left_hand_side", "_call_instantiation", "_chain_call"],
    ["_optional_chain", "_chain_tag"],
    ["_optional_chain", "_call_tag"],
    ["_new", "instantiation_expression", "call_expression", "tagged_template"],
  ];
  return groups.flatMap((names) => [
    names.map((name) => $[name]),
    names.map((name) => $[contextName("no_in", name)]),
  ]);
}

function contextRules(context, names, build) {
  const variants = {};
  for (const name of names) {
    variants[contextName(context, name)] = ($) => {
      const copy = new Proxy($, {
        get(target, key) {
          if (typeof key !== "string" || !names.has(key)) return target[key];
          const symbol = target[contextName(context, key)];
          return key.startsWith("_") ? symbol : alias(symbol, target[key]);
        },
      });
      return build(name, copy, $);
    };
  }
  return variants;
}

const leftHandSideRules = [
  "_left_hand_side",
  "_new",
  "_new_without_arguments",
  "new_expression",
  "_member",
  "_callable",
  "_call",
  "_call_member",
  "_optional_chain",
  "_chain_base",
  "_chain_tag",
  "_optional_member",
  "_optional_call",
  "_chain_member",
  "_chain_call",
  "_chain_non_null",
  "member_expression",
  "call_expression",
  "_call_tag",
  "tagged_template",
  "_call_non_null",
  "non_null_expression",
  "_call_instantiation",
  "instantiation_expression",
];

function forInitializerRules(rules) {
  const names = new Set([
    "_expression",
    "sequence_expression",
    "_expr",
    "assignment_expression",
    "assignment_array_pattern",
    "assignment_default",
    "assignment_rest",
    "_assignment_element",
    "_asserted_target",
    "_assignment_target",
    "_destructuring_target",
    "_simple_target",
    "_access_target",
    "conditional_expression",
    "arrow_function",
    "_concise_async",
    "_concise_ordinary",
    "_concise_expression",
    "yield_expression",

    "_binary",
    "binary_expression",
    "as_expression",
    "satisfies_expression",
    "_power_operand",
    "_power",
    "_unary",
    "unary_expression",
    "await_expression",
    "type_assertion",
    "_update",
    "update_expression",
    ...leftHandSideRules,
    "_primary_expression",
    "array",
    "_open_array",
    "_argument",
    "spread_element",
    "_initializer",
  ]);
  return contextRules("no_in", names, (name, context, $) => {
    if (name === "binary_expression") return binaryExpression(context, false);
    if (name === "conditional_expression") return conditional(context, $._expr);
    if (name === "_concise_expression")
      return rules[name](
        context,
        choice($._end_concise, $._iteration_separator),
      );
    return rules[name](context, $);
  });
}

function decoratorRules(rules) {
  const names = new Set([
    ...leftHandSideRules,
    "_super_access",
    "_super_target",
    "_super_constructor",
    "_super_non_null",
    "_super_tag",
    "_super_member",
  ]);
  return contextRules("decorator", names, (name, context, $) => {
    decoratorContexts.add(context);
    return rules[name](context, $);
  });
}

function functionHead(
  $,
  mode,
  { declaration = false, exported = false, required = false } = {},
) {
  const name = field("name", $._binding_identifier);
  return seq(
    ...(mode.includes("async")
      ? [
          ...(declaration ? [$._async_declaration_start] : []),
          alias($._async_modifier, "async"),
        ]
      : []),
    boundedWord($, "function"),
    ...(mode.includes("generator") ? ["*"] : []),
    required ? name : optional(name),
    exported
      ? signature(
          $,
          field(
            "parameters",
            alias($[`_exported_parameters_${mode}`], $.formal_parameters),
          ),
        )
      : $[`_signature_${mode}`],
  );
}

function signature($, parameters) {
  return seq(
    optional(field("type_parameters", $.type_parameters)),
    parameters,
    returnAnnotation($),
  );
}

function signatureTypeParameters($) {
  return field(
    "type_parameters",
    alias($._signature_type_parameters, $.type_parameters),
  );
}

function returnAnnotation($) {
  return optional(
    field("return_type", alias($._return_annotation, $.type_annotation)),
  );
}

function requiredType($, type) {
  return choice(type, alias($._required_type_name, $.type_identifier));
}

function typeParameterBody($, name, signature = false) {
  const constraint = seq(
    signature ? $._type_list_start : $._type_argument_start,
    field(
      "constraint",
      choice($._list_type, alias($._constraint_type_name, $.type_identifier)),
    ),
  );
  return seq(
    field("name", choice(name, $._type_keyword_name)),
    optional(
      seq(
        $._extends_keyword,
        signature
          ? constraint
          : choice(
              constraint,
              seq(
                $._constraint_await_start,
                field("constraint", $.await_expression),
              ),
            ),
      ),
    ),
    optional(seq("=", field("default", $._type))),
  );
}

function decoratedParameter($, decorators) {
  const trailing = seq(choice("export", "default"), decorators);
  const binding = choice($.parameter_property, $._decorated_binding);
  return choice(
    seq(decorators, binding),
    seq(
      optional(decorators),
      choice(
        seq(repeat($._parameter_modifier), trailing, binding),
        seq(
          $._static_parameter_modifiers,
          trailing,
          choice(
            alias($._nonstatic_parameter_property, $.parameter_property),
            $._decorated_binding,
          ),
        ),
      ),
    ),
  );
}

function parameterTail($, element) {
  return seq(
    optional(
      commaList(element, choice(",", alias($._missing_type_separator, ","))),
    ),
    ")",
  );
}

function typePredicate($, parameter) {
  return seq(
    $._predicate_start,
    field("parameter", parameter),
    alias($._same_line_is, "is"),
    field("type", $._type),
  );
}

function optionalOperand($, keyword, name, operand) {
  return seq(
    keyword,
    optional(seq($._restricted_operand, field(name, operand))),
    $._semicolon,
  );
}

function declarationPrefixes() {
  const prefixes = {
    plain: ($) => repeat($._declaration_modifier),
    modified: ($) => repeat($._decorated_modifier),
    decorated: ($) => $._decorated_prefix,
    split: ($) => $._split_prefix,
    split_leading: ($) => $._split_leading_prefix,
  };
  const rules = {
    _plain_static_prefix: ($) =>
      seq(
        prefixes.plain($),
        $._declaration_modifier_start,
        "static",
        prefixes.plain($),
      ),
    _decorated_prefix: ($) => seq(repeat1($.decorator), prefixes.modified($)),
    _modified_static_prefix: ($) =>
      seq(prefixes.modified($), "static", prefixes.modified($)),
    _decorated_static_prefix: ($) =>
      seq($._decorated_prefix, "static", prefixes.modified($)),
  };
  for (const [form, first] of [
    ["split", "modified"],
    ["split_leading", "decorated"],
  ]) {
    rules[`_${form}_prefix`] = ($) =>
      seq(prefixes[first]($), "default", $._decorated_prefix);
    rules[`_${form}_static_prefix`] = ($) =>
      choice(
        seq($[`_${first}_static_prefix`], "default", $._decorated_prefix),
        seq(prefixes[first]($), "default", $._decorated_static_prefix),
      );
  }
  return { rules, prefixes };
}

function declarationRules() {
  const { rules, prefixes } = declarationPrefixes();
  const label = (...parts) => parts.filter(Boolean).join("_");
  function variant(name, context, build) {
    const key = context ? `_${context}_${name}` : name;
    rules[key] ??= build;
    return ($) => (context ? alias($[key], $[name]) : $[key]);
  }

  function group(
    scope,
    form,
    { staticSeen = false, anonymous = false, final = false } = {},
  ) {
    const plain = form === "plain";
    const exported = scope === "exported";
    const prefix = label(!plain && form, staticSeen && "nonstatic");
    const context = label(
      prefix,
      scope,
      anonymous && "default",
      final && "final",
    );
    const key = `_${context || "plain"}_declaration`;
    const reference = ($) => $[key];
    if (rules[key]) return reference;
    const choices = [];
    rules[key] = ($) => choice(...choices.map((rule) => rule($)));

    const before = prefixes[form];
    const withStatic = ($) => $[`_${form}_static_prefix`];
    const head = ($) =>
      staticSeen ? before($) : choice(before($), withStatic($));
    const defaultHead = ($) =>
      seq(head($), "default", $._default_declaration_start);
    const add = (name, body) =>
      choices.push(variant(name, prefix, ($) => seq(head($), body($))));
    for (const name of [
      "enum_declaration",
      "global_declaration",
      "import_alias_declaration",
      "namespace_declaration",
      "type_alias_declaration",
      "variable_statement",
    ])
      add(name, ($) => $[`_${name}_body`]);
    for (const name of ["import_declaration", "lexical_declaration"])
      add(name, ($) => $[`_${plain ? "" : "decorated_"}${name}_body`]);

    choices.push(
      variant("interface_declaration", prefix, ($) =>
        seq(
          plain ? head($) : choice(head($), defaultHead($)),
          $._interface_declaration_body,
        ),
      ),
    );
    choices.push(
      variant("class_declaration", label(prefix, scope), ($) =>
        seq(
          plain
            ? head($)
            : choice(head($), seq(defaultHead($), optional("abstract"))),
          $[`_${label(scope, "class_head")}`],
        ),
      ),
    );
    const functionContext = label(
      prefix,
      exported && "exported",
      anonymous && "default",
    );
    for (const mode of modes) {
      const name = `${functionKind(mode)}_declaration`;
      const body = (binding) =>
        `_${label(exported && "exported", binding, name)}`;
      choices.push(
        variant(name, functionContext, ($) => {
          const normal = seq(
            head($),
            $[body(anonymous ? "optional" : "named")],
          );
          return plain
            ? normal
            : choice(normal, seq(defaultHead($), $[body("optional")]));
        }),
      );
    }

    const wrap = (name, build) => {
      const normal = build(staticSeen);
      const extra = !staticSeen && build(true);
      choices.push(
        variant(name, context, ($) => {
          const base = seq(before($), normal($));
          return extra ? choice(base, seq(withStatic($), extra($))) : base;
        }),
      );
    };
    const continuation = (scope, seen) =>
      group(scope, plain ? "plain" : "modified", {
        staticSeen: seen,
        anonymous,
        final,
      });
    wrap("ambient_declaration", (seen) => {
      const inner = continuation(exported ? "exported" : "ambient", seen);
      return ($) =>
        seq(
          $._ambient_modifier_start,
          "declare",
          field("declaration", inner($)),
        );
    });
    wrap("export_declaration", (seen) => {
      const inner = continuation("exported", seen);
      const next = { staticSeen: seen, final: true, anonymous };
      const after = !final && group("exported", "decorated", next);
      const afterDefault =
        !final && group("exported", "decorated", { ...next, anonymous: true });
      return ($) =>
        seq(
          "export",
          choice(
            field("declaration", after ? choice(inner($), after($)) : inner($)),
            $._export_clause,
            seq(
              boundedWord($, "default"),
              choice(
                seq(
                  $._default_declaration_start,
                  field("declaration", $._default_declaration),
                ),
                ...(afterDefault
                  ? [
                      seq(
                        $._default_decorators_start,
                        field("declaration", afterDefault($)),
                      ),
                    ]
                  : []),
                seq(
                  $._default_expression_start,
                  field("value", $._expr),
                  $._semicolon,
                ),
              ),
            ),
          ),
        );
    });
    if (!plain && !final)
      choices.push(
        group(scope, form === "decorated" ? "split_leading" : "split", {
          staticSeen,
          anonymous: true,
          final: true,
        }),
      );
    return reference;
  }
  group("", "plain");
  group("", "decorated");
  return rules;
}

function classDeclaration($, tail) {
  return seq(
    boundedWord($, "class"),
    optional(field("name", $._class_name)),
    tail,
  );
}

function classTail($, body) {
  return seq(
    optional(field("type_parameters", $.type_parameters)),
    repeat(choice($._class_extends, $._implements_clause)),
    field("body", body),
  );
}

const statements = {
  _statement: ($) =>
    choice(
      $._statement_list_item,
      alias($._single_expression_statement, $.expression_statement),
    ),
  _statement_list_item: ($) =>
    choice(
      $._plain_declaration,
      $._decorated_declaration,
      $.statement_block,
      $.empty_statement,
      $.expression_statement,
      $.return_statement,
      $.throw_statement,
      $.if_statement,
      $.switch_statement,
      $.while_statement,
      $.do_statement,
      $.for_statement,
      $.for_in_statement,
      $.for_of_statement,
      $.break_statement,
      $.continue_statement,
      $.labelled_statement,
      $.try_statement,
      $.with_statement,
      $.debugger_statement,
    ),
  _decorated_modifier: ($) =>
    seq(
      $._decorated_modifier_start,
      choice(
        ...typeMemberModifiers.filter(
          (name) => !["export", "declare", "static"].includes(name),
        ),
      ),
    ),
  _declaration_modifier: ($) =>
    seq($._declaration_modifier_start, $._declaration_modifier_word),
  _declaration_modifier_word: () =>
    choice(
      "abstract",
      "accessor",
      "async",
      "private",
      "protected",
      "public",
      "readonly",
    ),
  _heritage_type: ($) =>
    choice(
      seq($._heritage_expression_start, $._heritage_expression),
      seq(
        $._heritage_name_start,
        choice(
          $._heritage_expression,
          prec.dynamic(
            2,
            choice(
              $._namespace_name,
              alias($._generic_heritage_type, $.generic_type),
            ),
          ),
        ),
      ),
    ),
  _heritage_expression: ($) =>
    choice(
      $._left_hand_side,
      alias($._heritage_instantiation, $.instantiation_expression),
    ),
  _heritage_instantiation: ($) =>
    seq(
      field("expression", $._left_hand_side),
      field("type_arguments", $.type_arguments),
    ),
  _generic_heritage_type: ($) =>
    seq(
      field("name", $._namespace_name),
      field("type_arguments", $.type_arguments),
    ),
  _global_declaration_body: ($) =>
    seq(
      choice(
        "global",
        seq($._escaped_global_start, alias($._escaped_identifier, "global")),
      ),
      field("body", $.namespace_body),
    ),
  _namespace_declaration_body: ($) =>
    seq(
      choice(
        seq(
          boundedWord($, choice("namespace", "module")),
          $._contextual_name_start,
          field("name", $._namespace_name),
          field("body", $.namespace_body),
        ),
        seq(
          boundedWord($, "module"),
          $._contextual_name_start,
          field("name", $.string),
          optional(seq("with", field("attributes", $.object_type))),
          choice(field("body", $.namespace_body), $._semicolon),
        ),
      ),
    ),
  namespace_body: ($) => moduleBody($, "ordinary", $._block_tail),
  _interface_declaration_body: ($) =>
    seq(
      boundedWord($, "interface"),
      field("name", $._declaration_type_name),
      $._interface_tail,
    ),
  _interface_tail: ($) =>
    seq(
      optional(field("type_parameters", $.type_parameters)),
      repeat(
        choice(
          seq(
            $._extends_keyword,
            optional(commaList(field("extends", $._heritage_type))),
          ),
          $._implements_clause,
        ),
      ),
      field("body", alias($._interface_body, $.object_type)),
    ),
  _enum_declaration_body: ($) =>
    seq(
      optional(boundedWord($, "const")),
      boundedWord($, "enum"),
      $._contextual_name_start,
      field("name", $._binding_identifier),
      "{",
      scopedExpression($, "ordinary", $._enum_members),
    ),
  _enum_members: ($) => seq(optional(commaList($.enum_member)), "}"),
  enum_member: ($) =>
    seq(field("name", $._property_name), optional($._initializer)),
  decorator: ($) => seq("@", field("expression", $._decorator_left_hand_side)),
  decorated_parameter: ($) => decoratedParameter($, repeat1($.decorator)),
  _switched_decorated_parameter: ($) =>
    decoratedParameter(
      $,
      seq(
        $._parameter_decorators_start,
        repeat1($.decorator),
        $._parameter_decorators_end,
      ),
    ),
  _decorated_binding: ($) =>
    choice(
      $._binding_element,
      alias($._typed_binding, $.typed_parameter),
      $.rest_pattern,
    ),
  _parameter_modifier: ($) =>
    seq(
      $._parameter_modifier_start,
      choice(...typeMemberModifiers.filter((word) => word !== "static")),
    ),
  _static_parameter_modifiers: ($) =>
    seq(
      repeat($._parameter_modifier),
      $._parameter_modifier_start,
      "static",
      repeat($._parameter_modifier),
    ),
  parameter_property: ($) =>
    seq(
      choice(repeat1($._parameter_modifier), $._static_parameter_modifiers),
      $._parameter_property_binding,
    ),
  _nonstatic_parameter_property: ($) =>
    seq(repeat1($._parameter_modifier), $._parameter_property_binding),
  _parameter_property_binding: ($) =>
    seq(
      optional("..."),
      field("name", $._binding),
      optional("?"),
      optional(field("type", $.type_annotation)),
      optional($._initializer),
    ),
  statement_block: ($) => prec(1, seq("{", $._block_tail)),
  empty_statement: () => ";",
  _expression_statement_tail: ($) =>
    seq(field("expression", $._expression), $._semicolon),
  _single_expression_statement: ($) =>
    seq($._single_expression_start, $._expression_statement_tail),
  expression_statement: ($) =>
    choice(
      seq($._expression_start, $._expression_statement_tail),
      seq(
        $._standalone_declare_start,
        field(
          "expression",
          alias(choice("declare", $._escaped_identifier), $.identifier),
        ),
      ),
    ),
  labelled_statement: ($) =>
    seq(
      $._expression_start,
      field("label", $._value_identifier),
      ":",
      field("body", $._statement),
    ),
  _variable_statement_body: ($) =>
    seq(boundedWord($, "var"), declarators($), $._semicolon),
  _decorated_lexical_declaration_body: ($) =>
    choice(
      $._lexical_declaration_body,
      seq(field("kind", "using"), declarators($), $._semicolon),
    ),
  _lexical_declaration_body: ($) =>
    seq(
      choice(
        seq(
          boundedWord($, field("kind", choice("let", "const"))),
          declarators($),
        ),
        seq(field("kind", $._using_keyword), declarators($, false)),
      ),
      $._semicolon,
    ),
  _using_keyword: ($) =>
    seq($._using_declaration_start, choice("using", seq("await", "using"))),
  variable_declarator: ($) => declarator($, false),
  _initializer: ($) => seq("=", field("value", $._expr)),
  _binding: ($) =>
    choice($._binding_identifier, $.array_pattern, $.object_pattern),
  _binding_element: ($) => choice($._binding, $.assignment_pattern),
  assignment_pattern: ($) =>
    seq(field("left", $._binding), "=", field("right", $._expr)),
  array_pattern: ($) =>
    seq(
      $._open_bracket,
      repeat(seq(optional($._binding_element), ",")),
      optional(choice($._binding_element, $.rest_pattern)),
      "]",
    ),
  object_pattern: ($) =>
    seq(
      "{",
      repeat(seq($._binding_property, ",")),
      optional(choice($._binding_property, $.rest_property)),
      "}",
    ),
  _binding_property: ($) =>
    choice(
      $._binding_identifier,
      $.shorthand_assignment_pattern,
      $.pair_pattern,
    ),
  _binding_identifier: ($) =>
    choice(
      alias($._escaped_contextual_name, $.identifier),
      $._identifier,
      ...["await", "yield"].map((word) => alias(word, $.identifier)),
    ),
  shorthand_assignment_pattern: ($) =>
    seq(field("left", $._binding_identifier), "=", field("right", $._expr)),
  rest_property: ($) => seq("...", field("argument", $._binding_identifier)),
  pair_pattern: ($) =>
    seq(
      field("name", $._property_name),
      ":",
      field("value", $._binding_element),
    ),
  rest_pattern: ($) => seq("...", field("argument", $._binding)),
  _function_expression: ($) =>
    choice(...modes.map((mode) => $[`${functionKind(mode)}_expression`])),
  _parameter: ($) => choice($._undecorated_parameter, $.decorated_parameter),
  _switched_parameter: ($) =>
    choice(
      $._undecorated_parameter,
      alias($._switched_decorated_parameter, $.decorated_parameter),
    ),
  _undecorated_parameter: ($) =>
    choice(
      $._binding_element,
      $.rest_pattern,
      $.typed_parameter,
      $.parameter_property,
      alias($._invalid_signature_parameter, $.identifier),
    ),
  _parameter_tail: ($) => parameterTail($, $._parameter),
  _accessor_parameter_tail: ($) =>
    parameterTail($, field("parameter", $._parameter)),
  _switched_parameter_tail: ($) => parameterTail($, $._switched_parameter),
  _switched_accessor_parameter_tail: ($) =>
    parameterTail($, field("parameter", $._switched_parameter)),
  _accessor_parameters: ($) =>
    scopedParameters($, "ordinary", { accessor: true }),
  _arrow_head: ($) => arrowHead($, "ordinary"),
  _async_arrow_head: ($) =>
    seq(alias($._async_modifier, "async"), arrowHead($, "async")),
  arrow_function: ($) =>
    prec.right(
      1,
      choice(
        ...["ordinary", "async"].map((mode) =>
          seq(
            mode === "async" ? $._async_arrow_head : $._arrow_head,
            choice(block($, mode), $[`_concise_${mode}`]),
          ),
        ),
      ),
    ),
  _class_name: ($) =>
    choice(
      $._binding_identifier,
      alias($._implements_class_name, $.identifier),
    ),
  _class_head: ($) => classDeclaration($, $._class_tail),
  class_expression: ($) =>
    seq(
      repeat($.decorator),
      boundedWord($, "class"),
      optional(field("name", $._class_name)),
      $._class_tail,
    ),
  _ambient_class_head: ($) =>
    classDeclaration(
      $,
      classTail($, alias($._ambient_class_body, $.class_body)),
    ),
  _ambient_class_body: ($) => moduleBody($, "ordinary", $._class_body_tail),
  _exported_class_head: ($) => classDeclaration($, $._exported_class_tail),
  _class_tail: ($) => classTail($, $.class_body),
  _exported_class_tail: ($) =>
    classTail($, alias($._exported_class_body, $.class_body)),
  _class_extends: ($) =>
    seq(
      $._extends_keyword,
      optional(
        commaList(
          seq(
            $._heritage_expression_start,
            field("heritage", $._left_hand_side),
            optional(field("type_arguments", $.type_arguments)),
          ),
        ),
      ),
    ),
  _implements_clause: ($) =>
    seq(
      boundedWord($, "implements"),
      optional(commaList(field("implements", $._heritage_type))),
    ),
  _exported_class_body: ($) => moduleBody($, "async", $._class_body_tail),
  _class_start: ($) => $._module_class_start,
  class_body: ($) =>
    choice(
      seq(optional($._module_class_start), "{", $._class_body_tail),
      prec.dynamic(
        1,
        seq(
          $._class_start,
          "{",
          $._begin_module_class,
          $._class_body_tail,
          $._restore_module,
        ),
      ),
    ),
  _class_body_tail: ($) =>
    seq(
      repeat(
        choice(
          ";",
          $.class_field,
          $.method_definition,
          $.static_method,
          $.class_static_block,
          seq(alias($._class_index_signature, $.index_signature), $._semicolon),
        ),
      ),
      "}",
    ),
  class_static_block: ($) =>
    seq(classMemberPrefix($), "static", block($, "async")),
  class_field: ($) =>
    seq(
      classMemberPrefix($),
      field("name", choice($._property_name, $._private_name)),
      optional(choice("?", "!")),
      optional(field("type", $.type_annotation)),
      choice(
        $._semicolon,
        seq("=", scopedExpression($, "ordinary", $._field_value)),
      ),
    ),
  _field_value: ($) => seq(field("value", $._expr), $._semicolon),
  _instance_modifier: ($) =>
    choice(
      $._readonly_modifier,
      seq(
        $._modifier_start,
        choice(
          ...leadingTypeParameterModifiers.filter(
            (word) => word !== "static" && word !== "async",
          ),
          "export",
          "in",
        ),
      ),
    ),
  _constructor_head: ($) =>
    seq(
      $._constructor_start,
      field("name", choice(alias("constructor", $.identifier), $.string)),
    ),
  method_definition: ($) =>
    seq(
      repeat($.decorator),
      repeat($._instance_modifier),
      method($, true, $._async_instance_modifiers),
    ),
  static_method: ($) =>
    seq(
      repeat($.decorator),
      repeat($._instance_modifier),
      choice(
        seq("static", alias($._static_method_body, $.method_definition)),
        seq(
          $._async_instance_modifiers,
          "static",
          alias($._async_static_method_body, $.method_definition),
        ),
      ),
    ),
  _static_method_body: ($) =>
    seq(
      repeat($._instance_modifier),
      method($, true, $._async_instance_modifiers),
    ),
  _async_static_method_body: ($) =>
    seq(
      repeat($._instance_modifier),
      optional($._async_instance_modifiers),
      method($, true),
    ),
  _async_instance_modifiers: ($) => {
    const async = alias($._async_modifier, "async");
    return seq(async, repeat(choice($._instance_modifier, async)));
  },
  _object_method: ($) => method($, false, alias($._async_modifier, "async")),
  return_statement: ($) =>
    optionalOperand($, "return", "argument", $._expression),
  throw_statement: ($) =>
    seq(
      "throw",
      choice(
        seq(
          $._restricted_operand,
          field("argument", $._expression),
          $._semicolon,
        ),
        prec.right(seq($._throw_line_break, optional(";"))),
      ),
    ),
  break_statement: ($) =>
    optionalOperand($, "break", "label", $._value_identifier),
  continue_statement: ($) =>
    optionalOperand($, "continue", "label", $._value_identifier),
  debugger_statement: ($) => seq("debugger", $._semicolon),
  if_statement: ($) =>
    prec.right(
      seq(
        "if",
        "(",
        field("condition", $._expression),
        ")",
        field("consequence", $._statement),
        optional(seq("else", field("alternative", $._statement))),
      ),
    ),
  while_statement: ($) =>
    seq(
      "while",
      "(",
      field("condition", $._expression),
      ")",
      field("body", $._statement),
    ),
  with_statement: ($) =>
    seq(
      "with",
      "(",
      field("object", $._expression),
      ")",
      field("body", $._statement),
    ),
  do_statement: ($) =>
    seq(
      "do",
      field("body", $._statement),
      "while",
      "(",
      field("condition", $._expression),
      ")",
      choice(";", $._do_semicolon),
    ),
  _for_declaration_keyword: ($) =>
    choice(boundedWord($, choice("var", "let", "const")), $._using_keyword),
  _for_declarator: ($) => declarator($, true),
  _for_declaration: ($) => forDeclaration($, false),
  for_statement: ($) =>
    seq(
      "for",
      "(",
      optional(
        field("initializer", choice($._for_declaration, $._no_in_expression)),
      ),
      ";",
      optional(field("condition", $._expression)),
      ";",
      optional(field("update", $._expression)),
      ")",
      field("body", $._statement),
    ),
  for_in_statement: ($) => iteration($, "in"),
  for_of_statement: ($) => iteration($, "of"),
  switch_statement: ($) =>
    seq(
      "switch",
      "(",
      field("value", $._expression),
      ")",
      "{",
      repeat(choice($.switch_case, $.switch_default)),
      "}",
    ),
  switch_case: ($) =>
    seq(
      boundedWord($, "case"),
      field("value", $._expression),
      ":",
      repeat($._statement_list_item),
    ),
  switch_default: ($) => seq("default", ":", repeat($._statement_list_item)),
  try_statement: ($) =>
    seq(
      "try",
      field("body", $.statement_block),
      choice(
        seq(
          field("handler", $.catch_clause),
          optional(field("finalizer", $.finally_clause)),
        ),
        field("finalizer", $.finally_clause),
      ),
    ),
  catch_clause: ($) =>
    seq(
      "catch",
      optional(
        seq(
          "(",
          field("parameter", $._binding),
          optional(field("type", $.type_annotation)),
          ")",
        ),
      ),
      field("body", $.statement_block),
    ),
  finally_clause: ($) => seq("finally", field("body", $.statement_block)),
};

function declarators($, allowEmpty = true) {
  const list = seq(
    separated($.variable_declarator),
    optional(seq(",", $._declaration_end)),
  );
  return allowEmpty ? choice($._declaration_end, list) : list;
}

function declarator($, forInitializer) {
  return seq(
    field("name", $._binding),
    ...(forInitializer ? [] : [optional("!")]),
    optional(field("type", $.type_annotation)),
    optional(forInitializer ? $._no_in_initializer : $._initializer),
  );
}

function forDeclaration($, beforeOf) {
  const list = separated(alias($._for_declarator, $.variable_declarator));
  return seq(
    $._for_declaration_keyword,
    beforeOf ? list : optional(seq(list, optional(","))),
  );
}

function iteration($, operator) {
  const of = operator === "of";
  const left = field(
    "left",
    choice(
      of ? forDeclaration($, true) : $._for_declaration,
      prec.dynamic(1, $._no_in_destructuring_target),
      $._no_in_expression,
    ),
  );
  const head = seq(
    left,
    boundedWord($, operator),
    field("right", of ? $._expr : $._expression),
  );
  return seq(
    "for",
    ...(of ? [optional("await")] : []),
    "(",
    of
      ? choice(
          head,
          seq(
            field("left", $._for_declaration_keyword),
            "of",
            field("right", $._value_identifier),
          ),
        )
      : head,
    ")",
    field("body", $._statement),
  );
}

function classMemberPrefix($) {
  const modifiers = seq(
    repeat($._instance_modifier),
    optional($._async_instance_modifiers),
  );
  return seq(
    repeat($.decorator),
    modifiers,
    optional(seq("static", modifiers)),
  );
}

function method($, inClass, asyncModifier) {
  const property = field(
    "name",
    inClass ? choice($._property_name, $._private_name) : $._property_name,
  );
  const name = inClass ? seq(property, optional("?")) : property;
  const tail = (mode, accessor = false) =>
    seq(
      accessor ? $._accessor_signature : $[`_signature_${mode}`],
      inClass ? choice(block($, mode), $._semicolon) : block($, mode),
    );
  const asynchronous = choice(
    seq(name, tail("async")),
    seq("*", name, tail("async_generator")),
  );
  const accessor = seq(choice("get", "set"), property, tail("ordinary", true));
  const special = inClass
    ? choice(accessor, seq($._constructor_head, tail("ordinary")))
    : accessor;
  if (!asyncModifier) return choice(asynchronous, special);
  return choice(
    seq(name, tail("ordinary")),
    seq("*", name, tail("generator")),
    seq(asyncModifier, asynchronous),
    inClass ? seq(optional(asyncModifier), special) : special,
  );
}

function qualifiedTypePrefix($, owner, base) {
  return choice(
    seq(field(owner, base), ".", $._dotted_name_start),
    seq(field(owner, $.import_type), "."),
  );
}

const types = {
  type_annotation: ($) => seq(":", $._type),
  _declaration_type_name: ($) =>
    choice(
      reserved("contextual_identifier", alias($.identifier, $.type_identifier)),
      alias($._contextual_identifier, $.type_identifier),
      alias($._escaped_type_keyword, $.type_identifier),
      $._contextual_type_name,
    ),
  _type_name: ($) =>
    choice(
      $._reference_name,
      alias($._escaped_type_keyword, $.type_identifier),
    ),
  _reference_name: ($) =>
    choice(
      $._await_type_reference,
      alias($._escaped_contextual_name, $.type_identifier),
      alias($.identifier, $.type_identifier),
      $._contextual_type_name,
      alias($._contextual_identifier, $.type_identifier),
      ...["await", "yield"].map((word) => alias(word, $.type_identifier)),
    ),
  _contextual_type_name: ($) =>
    choice(
      alias($._escaped_identifier, $.type_identifier),
      alias($._escaped_type, $.type_identifier),
      ...contextualNames.map((word) => alias(word, $.type_identifier)),
      alias($._async_modifier, $.type_identifier),
    ),
  _qualified_name: ($) =>
    choice(
      $._reference_name,
      alias("function", $.type_identifier),
      $._private_name,
      alias($._reserved_type_identifier, $.type_identifier),
      seq(
        $._type_parameter_modifier_start,
        alias(
          choice(...leadingTypeParameterModifiers, "in"),
          $.type_identifier,
        ),
      ),
      $.nested_type_identifier,
    ),
  nested_type_identifier: ($) =>
    seq(
      qualifiedTypePrefix(
        $,
        "module",
        choice($._qualified_name, $._type_keyword_name),
      ),
      field("name", $._type_property),
    ),
  _type_keyword_name: ($) =>
    choice(
      alias($._escaped_type_keyword, $.type_identifier),
      ...qualifiedTypeKeywords.map((word) => alias(word, $.type_identifier)),
      alias($._type_operator_word, $.type_identifier),
    ),
  _type_operator_word: () => choice("readonly", "keyof", "infer", "unique"),
  _type_property: ($) =>
    choice(
      $._type_name,
      ...reservedWords.map((word) => alias(word, $.type_identifier)),
      alias($._escaped_reserved_identifier, $.type_identifier),
    ),
  _entity_name: ($) =>
    choice(
      $._type_name,
      alias("require", $.type_identifier),
      alias($._nested_entity_name, $.nested_type_identifier),
    ),
  _nested_entity_name: ($) =>
    seq(
      field("module", $._entity_name),
      ".",
      $._dotted_name_start,
      field("name", $._type_name),
    ),
  _namespace_name: ($) =>
    choice(
      $._reference_name,
      $._type_keyword_name,
      alias($._nested_namespace_name, $.nested_type_identifier),
    ),
  _nested_namespace_name: ($) =>
    seq(
      field("module", $._namespace_name),
      ".",
      $._dotted_name_start,
      field("name", $._type_property),
    ),
  _type: ($) => requiredType($, $._list_type),
  _list_type: ($) => choice($._non_conditional_type, $.conditional_type),
  _non_conditional_type: ($) =>
    choice($._union, $.function_type, $.constructor_type),
  _union: ($) => choice($._intersection, $.union_type),
  _intersection: ($) => choice($._prefix_type, $.intersection_type),
  _prefix_type: ($) =>
    choice(
      $._postfix_type,
      $.optional_type,
      alias($._this_predicate, $.type_predicate),
      $.asserts_predicate,
      $.type_operator,
      $.infer_type,
      alias($._unparenthesized_constructor_type, $.parenthesized_type),
    ),
  _unparenthesized_constructor_type: ($) =>
    seq($._missing_type_parenthesis, $.constructor_type),
  _unparenthesized_function_type: ($) =>
    seq($._function_type_start, $._missing_type_parenthesis, $.function_type),
  _postfix_type: ($) =>
    choice(
      $._qualified_name,
      $.import_type,
      $.generic_type,
      $.predefined_type,
      $.literal_type,
      $.this_type,
      $.parenthesized_type,
      $.array_type,
      $.indexed_access_type,
      alias($._postfix_type_operator, $.type_operator),
      $.tuple_type,
      $.object_type,
      $.mapped_type,
      $.type_query,
      $.template_literal_type,
    ),
  predefined_type: ($) =>
    choice(
      "void",
      ...qualifiedTypeKeywords,
      seq($._escaped_predefined_name, $._invalid_type_escape),
    ),
  literal_type: ($) =>
    choice(
      $.string,
      $.boolean,
      $.null,
      $._numeric_literal,
      seq(alias($._minus, "-"), $._numeric_literal),
    ),
  this_type: () => "this",
  parenthesized_type: ($) => seq("(", $._paren_boundary, $._type, ")"),
  array_type: ($) =>
    seq(
      field("element", $._postfix_type),
      alias($._same_line_bracket, "["),
      "]",
    ),
  indexed_access_type: ($) =>
    seq(field("object", $._postfix_type), $._type_index),
  _type_index: ($) =>
    seq(
      alias($._same_line_bracket, "["),
      $._type_list_start,
      field("index", $._list_type),
      "]",
    ),
  union_type: ($) =>
    seq(
      optional(field("left", $._union)),
      "|",
      field(
        "right",
        choice(
          requiredType($, $._intersection),
          alias($._unparenthesized_function_type, $.parenthesized_type),
        ),
      ),
    ),
  intersection_type: ($) =>
    seq(
      optional(field("left", $._intersection)),
      "&",
      field(
        "right",
        choice(
          requiredType($, $._prefix_type),
          alias($._unparenthesized_function_type, $.parenthesized_type),
        ),
      ),
    ),
  conditional_type: ($) =>
    seq(
      field("check", $._union),
      alias($._conditional_extends, "extends"),
      field("extends", requiredType($, $._non_conditional_type)),
      $._conditional_branches,
    ),
  _conditional_branches: ($) =>
    seq("?", field("consequence", $._type), ":", field("alternative", $._type)),
  _postfix_type_operator: ($) =>
    seq(
      field("type", $._postfix_type),
      field("operator", alias($._non_null, "!")),
    ),
  type_operator: ($) =>
    seq(
      choice(
        field("operator", choice("keyof", "unique", "?", "!")),
        seq(optional($._readonly_start), field("operator", "readonly")),
      ),
      field(
        "type",
        choice(
          requiredType($, $._prefix_type),
          alias($._operator_new_name, $.type_identifier),
          alias($._missing_type_operand, $.type_identifier),
        ),
      ),
    ),
  type_query: ($) =>
    prec.right(
      35,
      seq(
        "typeof",
        field("name", choice($._query_name, $.import_type)),
        optional(
          prec.dynamic(
            1,
            field(
              "type_arguments",
              alias($._attached_type_arguments, $.type_arguments),
            ),
          ),
        ),
      ),
    ),
  _query_name: ($) =>
    choice(
      $._identifier,
      alias($._type_query_identifier, $.identifier),
      $.this,
      alias($._query_member, $.member_expression),
    ),
  _query_member: ($) =>
    seq(
      qualifiedTypePrefix($, "object", $._query_name),
      field("property", $._identifier_name),
    ),
  import_type: ($) =>
    seq(
      "import",
      "(",
      field("source", $._type),
      optional(
        seq(
          ",",
          field("options", alias($._import_type_options, $.import_attributes)),
        ),
      ),
      ")",
    ),
  _import_type_options: ($) =>
    seq("{", "with", ":", $._attribute_list, optional(","), "}"),
  infer_type: ($) =>
    seq(
      "infer",
      field(
        "name",
        choice($._type_name, alias($._missing_type_operand, $.type_identifier)),
      ),
      optional(
        seq(
          $._extends_keyword,
          field("constraint", requiredType($, $._non_conditional_type)),
        ),
      ),
    ),
  template_literal_type: ($) =>
    template($, $.template_type_substitution, invalidTemplateEscape($)),
  template_type_substitution: ($) =>
    seq("$", token.immediate("{"), field("type", $._type), "}"),
  tuple_type: ($) => seq($._open_tuple_type, "]"),
  _open_tuple_type: ($) =>
    seq(
      $._open_bracket,
      optional(
        commaList(
          choice(
            seq($._type_list_start, choice($._list_type, $.rest_type)),
            $.named_tuple_member,
          ),
          choice(",", alias($._missing_type_separator, ",")),
        ),
      ),
    ),
  optional_type: ($) => seq($._postfix_type, $._type_question_start, "?"),
  rest_type: ($) => seq("...", $._type),
  named_tuple_member: ($) =>
    seq(
      $._tuple_label_start,
      optional("..."),
      field("name", choice($._identifier_name, $._private_name)),
      optional("?"),
      field("type", $.type_annotation),
    ),
  _explicit_signature_tail: ($) =>
    seq(
      field(
        "parameters",
        choice(
          alias($._explicit_type_parameters, $.formal_parameters),
          alias($._missing_signature_parameters, $.formal_parameters),
        ),
      ),
      choice("=>", alias($._missing_signature_arrow, "=>")),
      field("return_type", $._return_type),
    ),
  _explicit_type_parameters: ($) =>
    typeSignatureParameters($, $._parameter_tail),
  _function_type_parameter_tail: ($) =>
    choice(
      ")",
      seq($._undecorated_parameter, choice(")", seq(",", $._parameter_tail))),
    ),
  _function_type_parameters: ($) =>
    typeSignatureParameters($, $._function_type_parameter_tail),
  function_type: ($) =>
    prec.right(
      prec.dynamic(
        1,
        choice(
          seq(signatureTypeParameters($), $._explicit_signature_tail),
          seq(
            optional($._function_type_start),
            field(
              "parameters",
              alias($._function_type_parameters, $.formal_parameters),
            ),
            choice("=>", alias($._missing_function_arrow, "=>")),
            field("return_type", $._return_type),
          ),
        ),
      ),
    ),
  _constructor_type_start: ($) =>
    seq(
      optional(seq(optional($._type_parameter_modifier_start), "abstract")),
      "new",
    ),
  constructor_type: ($) =>
    prec.right(
      seq(
        $._constructor_type_start,
        optional(signatureTypeParameters($)),
        $._explicit_signature_tail,
      ),
    ),
  _return_type: ($) =>
    choice(
      seq(
        $._return_type_start,
        choice($._type, alias($._missing_signature_result, $.type_identifier)),
      ),
      alias($._signature_predicate, $.type_predicate),
    ),
  type_predicate: ($) => typePredicate($, $._value_identifier),
  _signature_predicate: ($) =>
    typePredicate($, choice($._binding_identifier, $._await_value_reference)),
  _this_predicate: ($) =>
    prec.right(
      seq(
        field("parameter", $.this),
        alias($._same_line_is, "is"),
        field("type", $._type),
      ),
    ),
  asserts_predicate: ($) =>
    prec.right(
      seq(
        $._asserts_start,
        "asserts",
        field("parameter", choice($._binding_identifier, $.this)),
        optional(seq(boundedWord($, "is"), field("type", $._type))),
      ),
    ),
  _return_annotation: ($) =>
    seq(":", choice(seq($._return_type_start, $._type), $.type_predicate)),
  object_type: ($) =>
    seq("{", scopedExpression($, "ordinary", $._object_type_tail)),
  _object_type_tail: ($) =>
    seq(
      repeat(
        choice(
          seq(
            alias($._modifier_property, $.property_signature),
            choice(",", ";"),
          ),
          seq(
            $._type_member,
            choice(
              ",",
              ";",
              $._line_break_asi,
              alias($._missing_type_separator, ";"),
            ),
          ),
        ),
      ),
      optional($._type_member),
      "}",
    ),
  _interface_body: ($) => seq("{", $._object_type_tail),
  _modifier_property: ($) =>
    seq(
      repeat($._type_member_modifier),
      $._delimited_modifier_start,
      field("name", $._identifier_name),
    ),
  _type_member: ($) =>
    choice(
      $.index_signature,
      $.property_signature,
      $.method_signature,
      $.call_signature,
      $.construct_signature,
    ),
  property_signature: ($) =>
    seq(
      repeat($._type_member_modifier),
      field("name", $._property_name),
      optional("?"),
      optional(field("type", $.type_annotation)),
    ),
  method_signature: ($) =>
    seq(
      repeat($._type_member_modifier),
      choice(
        seq(
          field("name", $._property_name),
          optional("?"),
          $._signature_ordinary,
        ),
        seq(
          choice("get", "set"),
          $._accessor_end,
          field("name", $._property_name),
          optional("?"),
          $._accessor_signature,
        ),
      ),
    ),
  call_signature: ($) => $._signature_ordinary,
  construct_signature: ($) =>
    seq($._construct_signature_start, "new", $._signature_ordinary),
  _accessor_signature: ($) => signature($, $._accessor_parameters),
  _type_member_modifier: ($) =>
    seq($._type_member_modifier_start, $._type_member_modifier_word),
  _type_member_modifier_word: () => choice(...typeMemberModifiers),
  _readonly_modifier: ($) => seq($._readonly_start, "readonly"),
  index_signature: ($) =>
    seq(
      repeat($._type_member_modifier),
      alias($._declared_index_bracket, "["),
      $._index_signature_body,
    ),
  _class_index_signature: ($) =>
    seq(
      classMemberPrefix($),
      alias($._declared_index_bracket, "["),
      $._index_signature_body,
    ),
  _index_signature_body: ($) =>
    seq(
      optional(
        commaList(
          seq(
            optional("..."),
            field("name", $._binding_identifier),
            optional("?"),
            optional(field("index", $.type_annotation)),
          ),
        ),
      ),
      "]",
      optional(field("type", $.type_annotation)),
    ),
  mapped_type: ($) =>
    seq($._mapped_type_start, "{", $._mapped_member, optional(";"), "}"),
  _mapped_member: ($) =>
    seq(
      optional($._mapped_readonly),
      $._mapped_key,
      optional($._mapped_optional),
      optional(field("type", $.type_annotation)),
    ),
  _mapped_readonly: () => seq(optional(choice("+", "-")), "readonly"),
  _mapped_optional: () => seq(optional(choice("+", "-")), "?"),
  _mapped_key: ($) =>
    seq(
      $._open_bracket,
      field("name", $._type_name),
      boundedWord($, "in"),
      field("source", $._type),
      optional(seq(boundedWord($, "as"), field("alias", $._type))),
      "]",
    ),
  generic_type: ($) => genericType($, choice($._qualified_name, $.import_type)),
  _expression_type_list: ($) =>
    commaList(seq($._type_argument_start, $._list_type)),
  _type_argument_list: ($) => commaList(seq($._type_list_start, $._list_type)),
  _attached_type_arguments: ($) =>
    seq(
      alias($._attached_angle, "<"),
      optional($._type_argument_list),
      choice(">", alias($._missing_type_angle, ">")),
    ),
  _open_type_arguments: ($) =>
    seq(
      choice(
        alias($._angle, "<"),
        alias($._committed_type_angle, "<"),
        alias($._committed_double_angle, "<"),
      ),
      optional($._expression_type_list),
    ),
  type_arguments: ($) => seq($._open_type_arguments, ">"),
  _instantiation_type_arguments: ($) =>
    seq($._open_type_arguments, $._instantiation_end, ">"),
  type_parameters: ($) =>
    seq($._single_open_angle, optional(commaList($.type_parameter)), ">"),
  _signature_type_parameters: ($) =>
    seq(
      $._single_open_angle,
      optional(
        commaList(
          alias($._signature_type_parameter, $.type_parameter),
          choice(",", alias($._missing_type_separator, ",")),
        ),
      ),
      choice(">", alias($._missing_signature_angle, ">")),
    ),
  _arrow_type_parameters: ($) =>
    seq(
      $._single_open_angle,
      alias($._first_arrow_type_parameter, $.type_parameter),
      repeat(seq(",", $.type_parameter)),
      optional(","),
      ">",
    ),
  _leading_type_parameter_modifier: ($) =>
    choice(
      $._readonly_modifier,
      seq(
        $._type_parameter_modifier_prefix,
        choice(...leadingTypeParameterModifiers),
      ),
    ),
  _type_parameter_modifier_prefix: ($) =>
    choice($._type_parameter_modifier_start, $._binding_modifier_start),
  _type_parameter_modifier: ($) =>
    choice(
      $._leading_type_parameter_modifier,
      seq($._type_parameter_modifier_prefix, "in"),
    ),
  _signature_type_parameter: ($) =>
    seq(
      repeat($._type_parameter_modifier),
      typeParameterBody($, $._reference_name, true),
    ),
  type_parameter: ($) =>
    seq(repeat($._type_parameter_modifier), $._type_parameter_body),
  _first_arrow_type_parameter: ($) =>
    seq(
      optional(
        seq(
          $._leading_type_parameter_modifier,
          repeat($._type_parameter_modifier),
        ),
      ),
      $._type_parameter_body,
    ),
  _type_parameter_body: ($) =>
    typeParameterBody(
      $,
      choice(
        reserved(
          "contextual_identifier",
          alias($.identifier, $.type_identifier),
        ),
        $._await_type_reference,
        alias($._contextual_identifier, $.type_identifier),
        $._contextual_type_name,
      ),
    ),
  _type_alias_declaration_body: ($) =>
    seq(
      boundedWord($, "type"),
      $._alias_name_start,
      field("name", $._declaration_type_name),
      optional(field("type_parameters", $.type_parameters)),
      "=",
      field("value", choice($._type, alias($._intrinsic, $.predefined_type))),
      $._semicolon,
    ),
  typed_parameter: ($) => choice($._typed_binding, $._this_parameter),
  _typed_binding: ($) =>
    seq(
      optional("..."),
      field("name", $._binding),
      choice(
        seq("?", optional(field("type", $.type_annotation))),
        field("type", $.type_annotation),
      ),
      optional($._initializer),
    ),
  _this_parameter: ($) =>
    seq(
      field("name", choice($.this, alias($._escaped_parameter_this, $.this))),
      optional(field("type", $.type_annotation)),
    ),
  _escaped_parameter_this: ($) => alias($._escaped_this, "this"),
};

function phaseImport($, phase, clause) {
  return seq(
    field("phase", phase),
    choice(
      field(
        "source",
        choice($.string, seq($._phase_expression_start, $._expression)),
      ),
      seq(field("clause", clause), $._from_source),
    ),
  );
}

const modules = {
  _type_only_modifier: ($) => choice("type", alias($._escaped_type, "type")),
  _decorated_import_declaration_body: ($) =>
    choice(
      $._import_declaration_body,
      seq(
        boundedWord($, "import"),
        $._decorated_import_expression_start,
        field("source", $._expression),
        optional(field("attributes", $.import_attributes)),
        $._semicolon,
      ),
    ),
  _import_declaration_body: ($) =>
    seq(
      boundedWord($, "import"),
      choice(
        field("source", $.string),
        seq($._import_expression_start, field("source", $._expression)),
        seq(
          optional($._type_import_modifier),
          field("clause", $.import_clause),
          $._from_source,
        ),
        seq(
          $._import_modifier_start,
          choice(
            phaseImport($, "source", $.import_clause),
            phaseImport(
              $,
              "defer",
              choice(
                $.namespace_import,
                alias($._named_or_default_import, $.import_clause),
              ),
            ),
          ),
        ),
      ),
      optional(field("attributes", $.import_attributes)),
      $._semicolon,
    ),
  _type_import_modifier: ($) =>
    seq($._import_modifier_start, $._type_only_modifier),
  _import_alias_declaration_body: ($) =>
    seq(
      boundedWord($, "import"),
      optional($._type_import_modifier),
      field("name", $._binding_identifier),
      "=",
      field("value", choice($._entity_name, $.external_module_reference)),
      $._semicolon,
    ),
  external_module_reference: ($) =>
    seq("require", "(", field("source", $._module_specifier), ")"),
  _module_specifier: ($) =>
    choice($.string, seq($._module_expression_start, $._expression)),
  import_clause: ($) => choice($.namespace_import, $._named_or_default_import),
  _named_or_default_import: ($) =>
    choice(
      $._binding_identifier,
      $.named_imports,
      seq(
        $._binding_identifier,
        ",",
        choice($.namespace_import, $.named_imports),
      ),
    ),
  namespace_import: ($) =>
    seq("*", boundedWord($, "as"), field("alias", $._binding_identifier)),
  named_imports: ($) => seq("{", optional(commaList($.import_specifier)), "}"),
  import_specifier: ($) =>
    seq(
      optional($._type_only_modifier),
      choice(
        field("name", $._binding_identifier),
        seq(
          field("name", $._export_name),
          boundedWord($, "as"),
          field("alias", $._binding_identifier),
        ),
      ),
    ),
  _export_name: ($) => choice($._identifier_name, $.string),
  import_attributes: ($) => seq("with", $._attribute_list),
  _export_attributes: ($) =>
    seq(alias($._export_with, "with"), $._attribute_list),
  _attribute_list: ($) =>
    seq("{", optional(commaList($.import_attribute)), "}"),
  import_attribute: ($) =>
    seq(field("key", $._export_name), ":", field("value", $._expr)),
  _default_declaration: ($) =>
    choice(
      ...modes.map((mode) => {
        const name = `${functionKind(mode)}_declaration`;
        return alias($[`_exported_optional_${name}`], $[name]);
      }),
      alias($._default_class, $.class_declaration),
      alias($._interface_declaration_body, $.interface_declaration),
    ),
  _default_class: ($) => seq(optional("abstract"), $._exported_class_head),
  _export_clause: ($) =>
    choice(
      seq("=", field("value", $._expr), $._semicolon),
      seq(
        "as",
        boundedWord($, "namespace"),
        field("name", $._binding_identifier),
        $._semicolon,
      ),
      seq(
        optional(boundedWord($, "type")),
        field("clause", $.named_exports),
        optional($._from_clause),
        $._semicolon,
      ),
      seq(
        optional(boundedWord($, "type")),
        field("clause", $.namespace_export),
        $._from_clause,
        $._semicolon,
      ),
    ),
  _from_source: ($) =>
    seq(boundedWord($, "from"), field("source", $._module_specifier)),
  _from_clause: ($) =>
    seq(
      $._from_source,
      optional(
        field("attributes", alias($._export_attributes, $.import_attributes)),
      ),
    ),
  namespace_export: ($) =>
    seq(
      "*",
      optional(seq(boundedWord($, "as"), field("alias", $._export_name))),
    ),
  named_exports: ($) => seq("{", optional(commaList($.export_specifier)), "}"),
  export_specifier: ($) =>
    seq(
      optional($._type_only_modifier),
      field("name", $._export_name),
      optional(seq(boundedWord($, "as"), field("alias", $._export_name))),
    ),
};

export default grammar({
  name: "typescript",
  word: ($) => $.identifier,
  reserved: {
    global: () => reservedWords,
    contextual_identifier: () => [...reservedWords, "await", "yield"],
  },
  inline: ($) => [
    $._async_instance_modifiers,
    $._declaration_modifier_word,
    $._type_only_modifier,
    $._type_member_modifier_word,
    $._type_operator_word,
    $._callable,
    $._no_in_callable,
    $._type_parameter_modifier_prefix,
  ],
  extras: ($) => [$._whitespace, $.comment, $._end_line_break],
  conflicts: ($) => [
    ...regexpConflicts($),
    ...expressionConflicts($),
    [$._left_hand_side, $._call_instantiation, $.import_call, $._call_tag],
    [
      $._no_in_left_hand_side,
      $._no_in_call_instantiation,
      $.import_call,
      $._no_in_call_tag,
    ],
    [$._super_target, $._super_tag, $.new_expression, $._new_without_arguments],
    [
      $._super_target,
      $._super_tag,
      $._no_in_new_expression,
      $._no_in_new_without_arguments,
    ],
    [$.class_body, $._class_start],
    [
      $._identifier_word,
      $._async_function_expression_head,
      $._async_generator_expression_head,
    ],
    [$._type_keyword_name, $._identifier_word],
    [$._reference_name, $._identifier_word],
    [$._contextual_type_name, $._identifier_word],
    [$._identifier_word, $.import_specifier],
    [$._identifier_word, $.export_specifier],
    [$._identifier_word, $.for_of_statement],
    [$._identifier_word, $._async_arrow_head],
    [$._module_parameters, $._plain_parameters],
    [$._formal_open, $.parenthesized_expression],
    [$._formal_open, $.parenthesized_type],
    [$._assignment_property, $._open_object],
    [$.assignment_object_pattern, $._open_object],
    [$._non_conditional_type, $.conditional_type],
    [$.union_type, $.intersection_type],
    [$._union, $.intersection_type],
    [$._non_conditional_type, $.union_type],
    [$.infer_type],
    [$.type_operator, $._readonly_modifier],
    [$._decorator_left_hand_side, $._decorator_call_member],
    [$._decorator_left_hand_side, $._decorator_chain_member],
    [$._decorator_optional_chain, $._decorator_chain_tag],
    [$._decorator_optional_chain, $._decorator_call_tag],
    [$._decorator_new, $._decorator_member_expression],
    [$._decorator_instantiation_expression, $._decorator_new_without_arguments],
    [$._decorator_super_access, $._decorator_super_target],
    [$._decorator_super_member, $._decorator_super_target],
    [$._reference_name, $._value_identifier],
    [$._await_value_reference, $._await_type_reference],
    [$._type_keyword_name, $.predefined_type],
    [$._type_keyword_name, $.type_operator],
    [$._reference_name, $._type_parameter_body],
  ],
  externals: ($) => [
    $._source_start,
    $._hashbang_start,
    $._unicode_identifier,
    $._escaped_identifier_start,
    $._escaped_contextual_name_start,
    $._escaped_predefined_name_start,
    $._escaped_type_operator_start,
    $._escaped_type_start,
    $._escaped_const_start,
    $._escaped_this_start,
    $._escaped_target_start,
    $._escaped_meta_start,
    $._escaped_global_start,
    $._constructor_start,
    $._escaped_reserved_identifier_start,
    $._simple_escape,
    $._optional_chain_operator,
    $._conditional_start,
    $._dotted_name_start,
    $._rx_nul,
    $._rx_supplementary,
    $._single_string,
    $._double_string,
    $._whitespace,
    $._line_comment_start,
    $._block_comment_start,
    $.comment_text,
    $._line_comment_end,
    $._block_comment_end,
    $._template_chars,
    $._invalid_template_escape,
    $._rx_open_ordinary,
    $._rx_open_u,
    $._rx_open_v,
    $._rx_close,
    $._rx_close_with_flags,
    $._asi,
    $._line_break_asi,
    $._throw_line_break,
    $._restricted_operand,
    $._end_line_break,
    $._expression_start,
    $._single_expression_start,
    $._async_declaration_start,
    $._declaration_modifier_start,
    $._decorated_modifier_start,
    $._ambient_modifier_start,
    $._default_decorators_start,
    $._standalone_declare_start,
    $._using_declaration_start,
    ...functionTokens($),
    $._paren_boundary,
    $._arrow_parameter_open,
    $._arrow_parameters_start,
    $._contextual_name_start,
    $._heritage_name_start,
    $._heritage_expression_start,
    $._implements_class_name,
    $._declared_index_bracket,
    $._type_argument_start,
    $._type_list_start,
    $._tuple_label_start,
    $._operator_new_name,
    $._type_query_identifier,
    $._instantiation_end,
    $._committed_type_angle,
    $._committed_double_angle,
    $._function_type_start,
    $._type_parameter_modifier_start,
    $._binding_modifier_start,
    $._required_type_name,
    $._constraint_type_name,
    $._constraint_await_start,
    $._reserved_type_identifier,
    $._missing_type_parenthesis,
    $._missing_type_angle,
    $._missing_signature_angle,
    $._missing_signature_parameters,
    $._missing_signature_arrow,
    $._missing_function_arrow,
    $._invalid_type_escape,
    $._missing_signature_result,
    $._missing_type_operand,
    $._missing_type_separator,
    $._invalid_signature_parameter,
    $._non_null,
    $._conditional_extends,
    $._mapped_type_start,
    $._intrinsic,
    $._as_operator,
    $._satisfies_operator,
    $._same_line_is,
    $._type_question_start,
    $._attached_angle,
    $._double_angle_start,
    $._same_line_bracket,
    $._postfix_increment,
    $._postfix_decrement,
    $._arrow,
    $._same_line_arrow,
    $._async_modifier,
    $._modifier_start,
    $._parameter_modifier_start,
    $._module_await_start,
    $._declaration_end,
    $._import_expression_start,
    $._decorated_import_expression_start,
    $._alias_name_start,
    $._import_modifier_start,
    $._export_with,
    $._module_expression_start,
    $._phase_expression_start,
    $._import_before_angle,
    $._readonly_start,
    $._accessor_end,
    $._type_member_modifier_start,
    $._delimited_modifier_start,
    $._construct_signature_start,
    $._return_type_start,
    $._predicate_start,
    $._asserts_start,
    $._do_semicolon,
    $.private_identifier,
    $._escaped_private_start,
    $._private_name_text,
    $.identifier_text,
    $._identifier_escape_start,
    $._identifier_end,
    $._default_expression_start,
    $._default_declaration_start,
    $._word_boundary,
    $._decimal_integer_end,
    $._radix_integer_end,
    $._bigint_suffix,
    $._numeric_separator,
    $._exponent_lower,
    $._exponent_upper,
    $._decimal_run,
    $._hex_run,
    $._octal_run,
    $._binary_run,
    $._string_hex_start,
    $._string_unicode_start,
    $.hex4_digits,
    $.code_point,
    $._plus,
    $._minus,
    $._error_sentinel,
    ...regexpExternals($),
    "(",
    "=",
    ",",
    "with",
    "from",
    "[",
    "{",
    "*",
    "/",
    "instanceof",
    "is",
    "new",
    "await",
    "yield",
    $._less_than,
  ],
  rules: {
    source_file: ($) =>
      seq(
        choice($._source_start, $.hashbang_comment),
        repeat($._statement_list_item),
      ),
    hashbang_comment: ($) =>
      seq(
        alias($._hashbang_start, "#!"),
        optional($.comment_text),
        $._line_comment_end,
      ),
    comment: ($) =>
      choice(
        seq(
          alias($._line_comment_start, $.comment_marker),
          optional($.comment_text),
          $._line_comment_end,
        ),
        seq(
          alias($._block_comment_start, $.comment_marker),
          optional($.comment_text),
          alias($._block_comment_end, "*/"),
        ),
      ),
    _extends_keyword: ($) =>
      choice(
        boundedWord($, "extends"),
        alias($._conditional_extends, "extends"),
      ),
    _angle: ($) => choice($._less_than, $._double_angle_start),
    _single_open_angle: ($) =>
      choice(alias($._less_than, "<"), alias($._committed_type_angle, "<")),
    _open_bracket: ($) => choice("[", alias($._same_line_bracket, "[")),
    ...types,
    _identifier: ($) => choice($.identifier, $._identifier_word),
    _await_value_reference: ($) =>
      seq(alias($._await_reference, $.identifier), $._await_reference_end),
    _await_type_reference: ($) =>
      seq(alias($._await_reference, $.type_identifier), $._await_reference_end),
    _value_identifier: ($) =>
      choice(
        $._await_value_reference,
        reserved("contextual_identifier", $.identifier),
        $._identifier_word,
      ),
    _identifier_word: ($) =>
      choice(
        ...[...contextualNames, ...qualifiedTypeKeywords].map((key) =>
          alias(key, $.identifier),
        ),
        alias($._type_operator_word, $.identifier),
        alias($._escaped_identifier, $.identifier),
        alias($._escaped_type_keyword, $.identifier),
        alias($._escaped_type, $.identifier),
        alias($._async_modifier, $.identifier),
        alias($._contextual_identifier, $.identifier),
      ),
    _identifier_name: ($) =>
      choice(
        alias($._escaped_contextual_name, $.identifier),
        $._identifier,
        ...[...reservedWords, "await", "yield"].map((word) =>
          alias(word, $.identifier),
        ),
        alias($._escaped_reserved_identifier, $.identifier),
      ),
    _semicolon: ($) => choice(";", $._asi),

    _escaped_identifier: ($) =>
      choice(
        $._unicode_identifier,
        seq($._escaped_identifier_start, $._identifier_body),
      ),
    _escaped_reserved_identifier: ($) =>
      seq($._escaped_reserved_identifier_start, $._identifier_body),
    _escaped_contextual_name: ($) =>
      seq($._escaped_contextual_name_start, $._identifier_body),
    _escaped_type: ($) => seq($._escaped_type_start, $._identifier_body),
    _escaped_const: ($) => seq($._escaped_const_start, $._identifier_body),
    _escaped_this: ($) => seq($._escaped_this_start, $._identifier_body),
    _escaped_target: ($) => seq($._escaped_target_start, $._identifier_body),
    _escaped_meta: ($) => seq($._escaped_meta_start, $._identifier_body),
    _escaped_predefined_name: ($) =>
      seq($._escaped_predefined_name_start, $._identifier_body),
    _escaped_type_keyword: ($) =>
      choice(
        $._escaped_predefined_name,
        seq($._escaped_type_operator_start, $._identifier_body),
      ),
    _private_name: ($) =>
      choice(
        $.private_identifier,
        alias($._escaped_private, $.private_identifier),
      ),
    _escaped_private: ($) =>
      seq(
        $._escaped_private_start,
        field("part", alias($._private_name_text, $.identifier_text)),
        repeat($._identifier_part),
        $._identifier_end,
      ),
    _identifier_body: ($) =>
      seq(repeat1($._identifier_part), $._identifier_end),
    _identifier_part: ($) =>
      field(
        "part",
        choice(
          $.identifier_text,
          alias($._identifier_escape, $.escape_sequence),
        ),
      ),
    _identifier_escape: ($) =>
      seq(alias($._identifier_escape_start, "\\u"), unicodeEscapeBody($)),
    identifier: () => word,
    ...functionBodies,
    ...declarationRules(),
    ...statements,
    ...expressions,
    ...forInitializerRules({
      ...expressions,
      ...functionBodies,
      ...statements,
    }),
    ...decoratorRules(expressions),
    ...modules,
    ...lexical,
    ...regexpRules,
  },
});
