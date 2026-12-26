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
];

const typeMemberModifiers = [
  ...leadingTypeParameterModifiers.filter((word) => word !== "const"),
  "export",
  "in",
  "readonly",
  "static",
];

function openTypeArguments($, undecided) {
  return seq(
    choice(
      undecided,
      alias($._committed_type_angle, "<"),
      alias($._committed_double_angle, "<"),
    ),
    optional($._expression_type_list),
  );
}

function enclosed(name, close, contents) {
  const open = `_open_${name.replace(/^_/, "")}`;
  return { [open]: contents, [name]: ($) => seq($[open], close) };
}

function separated(rule) {
  return seq(rule, repeat(seq(",", rule)));
}

function commaList(rule) {
  return seq(separated(rule), optional(","));
}

function fieldListRules(name, element) {
  const next = `_next_${name}`;
  return {
    [`_${name}_list`]: ($) => seq(element($), repeat($[next]), optional(",")),
    [next]: ($) => seq(",", element($)),
  };
}

function boundedWord($, token) {
  return seq(token, $._word_boundary);
}

function identifierCharacters(ranges) {
  return String.raw`[${characterClass(ranges)}&&[\u{0}-\u{ffff}]]`;
}

const word = new RustRegex(
  `${identifierCharacters(typescript.start)}${identifierCharacters(typescript.continuation)}*`,
);

function digitRules(name, base = name) {
  const first = `_${name}_run`;
  const digits = `${base}_digits`;
  const separated = `separated_${name}`;
  const next = `_next_${base}_group`;
  return {
    [`_${name}_digits`]: ($) =>
      choice(alias($[first], $[digits]), alias($[separated], $[digits])),
    [separated]: ($) =>
      seq(field("group", alias($[first], $.digit_group)), repeat1($[next])),
    [next]: ($) =>
      seq(
        alias($._numeric_separator, "_"),
        field("group", alias($[`_${base}_run`], $.digit_group)),
      ),
  };
}

function unicodeEscapeBody($) {
  return choice(
    field("value", $.hex4_digits),
    seq(
      token.immediate("{"),
      field("value", $.code_point),
      // Prefer the ordinary closing brace when recovery enables both tokens.
      token.immediate(prec(-1, "}")),
    ),
  );
}

function openString($, quote, content) {
  return seq(
    quote,
    repeat(choice(alias(content, $.string_content), $._escape)),
  );
}

const lexical = {
  _numeric_literal: ($) => choice($.number, $.bigint),
  number: ($) =>
    choice(
      seq($._decimal_integer, $._decimal_integer_end),
      seq($._radix_integer, $._radix_integer_end),
      boundedWord($, $._decimal_real),
    ),
  _decimal_real: ($) =>
    choice(
      seq($._decimal_integer, $.exponent_part),
      seq($._decimal_fraction, optional($.exponent_part)),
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
    choice(
      seq($._open_double_string, token.immediate('"')),
      seq($._open_single_string, token.immediate("'")),
    ),
  _open_double_string: ($) => openString($, '"', $._double_string),
  _open_single_string: ($) => openString($, "'", $._single_string),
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

function closing(bracket) {
  return field("closing", bracket);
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
      closing("}"),
    ),
  );
}

function lookaround($, operators) {
  return seq(
    field("opening", "("),
    "?",
    operators,
    optional(field("body", $.disjunction)),
  );
}

function regexpCharacters($, excluded) {
  const range = (characters) =>
    new RustRegex(`[${characters}&&[^${excluded}]]`);
  return [
    token(
      choice(
        range(String.raw`\x01-\u{d7ff}`),
        range(String.raw`\u{e000}-\u{ffff}`),
      ),
    ),
    $._rx_source_character,
  ].map((character) => alias(character, $.public_source_character));
}

function classRangesRules(unicode) {
  const member = ($, atom) =>
    unicode
      ? choice($[atom], alias($[`_set_${atom}`], $[`public_${atom}`]))
      : $[atom];
  return {
    nonempty_class_ranges: ($) =>
      choice(
        seq(repeat1($._class_range), optional($._class_tail)),
        $._class_tail,
      ),
    _class_range: ($) => classRange($.class_atom, $.class_atom),
    _class_tail: ($) =>
      seq(member($, "class_atom"), optional($.nonempty_class_ranges_no_dash)),
    nonempty_class_ranges_no_dash: ($) =>
      seq(
        repeat(member($, "class_atom_no_dash")),
        choice(
          member($, "class_atom"),
          seq(
            classRange($.class_atom_no_dash, $.class_atom),
            optional($.nonempty_class_ranges),
          ),
        ),
      ),
    class_atom: ($) => choice("-", $.class_atom_no_dash),
    class_atom_no_dash: ($) =>
      choice(
        ...regexpCharacters($, String.raw`\r\n\u2028\u2029\\\]-`),
        $.class_escape,
        ...(!unicode ? [alias($._class_literal_backslash, "\\")] : []),
      ),
    class_escape: ($) =>
      choice(
        "\\b",
        $.character_escape,
        ...(unicode
          ? ["\\-"]
          : [
              $.character_class_escape,
              seq(alias($._class_control_start, "\\c"), $.class_control_letter),
            ]),
      ),
    ...(unicode
      ? {
          _set_class_atom: ($) =>
            alias($._set_class_atom_no_dash, $.public_class_atom_no_dash),
          _set_class_atom_no_dash: ($) =>
            alias($._set_class_escape, $.public_class_escape),
          _set_class_escape: ($) => $.character_class_escape,
        }
      : { class_control_letter: () => /[0-9_]/ }),
  };
}

function classSetRules() {
  return {
    class_set_expression: ($) =>
      choice($.class_union, $.class_intersection, $.class_subtraction),
    class_union: ($) => repeat1(choice($.class_set_range, $.class_set_operand)),
    class_intersection: ($) =>
      seq(field("left", $.class_set_operand), repeat1($._intersected_operand)),
    _intersected_operand: ($) =>
      seq(
        alias($._class_intersection, "&&"),
        field("right", $.class_set_operand),
      ),
    class_subtraction: ($) =>
      seq(field("left", $.class_set_operand), repeat1($._subtracted_operand)),
    _subtracted_operand: ($) =>
      seq(
        alias($._class_subtraction, "--"),
        field("right", $.class_set_operand),
      ),
    class_set_range: ($) =>
      classRange($.class_set_character, $.class_set_character),
    class_set_operand: ($) =>
      choice($.nested_class, $.class_string_disjunction, $.class_set_character),
    nested_class: ($) =>
      choice(
        seq($._open_character_class, closing("]")),
        $.character_class_escape,
      ),
    ...enclosed("class_string_disjunction", closing("}"), ($) =>
      seq(
        "\\q",
        field("opening", "{"),
        optional($.class_string_disjunction_contents),
      ),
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
  _open_braced_quantifier: bracedQuantifier,
  quantifier: ($) => seq($.quantifier_prefix, optional(field("modifier", "?"))),
  quantifier_prefix: ($) =>
    choice(
      field("operator", choice("*", "+", "?")),
      seq($._open_braced_quantifier, closing("}")),
    ),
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
    _open_lookahead: ($) => lookaround($, choice("=", "!")),
    _open_lookbehind: ($) => lookaround($, choice("<=", "<!")),
    pattern: ($) => field("body", $.disjunction),
    disjunction: ($) => alternation($.alternative),
    alternative: ($) => repeat1($.term),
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
        unicode
          ? seq($._open_lookahead, closing(")"))
          : $.quantifiable_assertion,
        seq($._open_lookbehind, closing(")")),
      ),
    [atomName]: ($) =>
      choice(
        $[patternCharacterName],
        ".",
        $.atom_escape,
        $.character_class,
        seq($._open_group, closing(")")),
        ...(!unicode
          ? [alias($._literal_backslash, "\\"), $.invalid_braced_quantifier]
          : []),
      ),
    _open_group: ($) =>
      seq(
        field("opening", "("),
        choice(
          optional($.group_specifier),
          seq(
            "?",
            optional(field("enable", $.regular_expression_modifiers)),
            optional(
              seq(
                "-",
                optional(field("disable", $.regular_expression_modifiers)),
              ),
            ),
            ":",
          ),
        ),
        optional(field("body", $.disjunction)),
      ),
    ...(!unicode
      ? {
          quantifiable_assertion: ($) => seq($._open_lookahead, closing(")")),
          invalid_braced_quantifier: ($) =>
            seq($._open_braced_quantifier, closing("}")),
        }
      : {}),
    [patternCharacterName]: ($) =>
      choice(
        ...regexpCharacters(
          $,
          unicode
            ? String.raw`/\r\n\u2028\u2029$()*+.?\[\]^{|}\\`
            : String.raw`/\r\n\u2028\u2029$()*+.?\[^{|\\`,
        ),
        ...(!unicode
          ? [alias($._literal_open_brace, $.public_source_character)]
          : []),
      ),
    group_specifier: ($) => seq("?", $.group_name),
    ...enclosed("group_name", closing(">"), ($) =>
      seq(field("opening", "<"), field("name", $.reg_exp_identifier_name)),
    ),
    reg_exp_identifier_name: ($) =>
      choice(
        $.identifier_text,
        seq(optional($.identifier_text), repeat1($._escaped_identifier_part)),
      ),
    _escaped_identifier_part: ($) =>
      seq(
        unicode
          ? $.reg_exp_unicode_escape_sequence
          : alias(
              $._identifier_unicode_escape_sequence,
              $.public_reg_exp_unicode_escape_sequence,
            ),
        optional(alias($._identifier_part_text, $.public_identifier_text)),
      ),
    identifier_text: ($) =>
      seq(
        choice($._identifier_start, $._rx_supplementary),
        optional($._identifier_part_text),
      ),
    _identifier_start: () => new RustRegex(identifierCharacters(regexp.start)),
    _identifier_part_text: ($) =>
      repeat1(
        choice(
          new RustRegex(`${identifierCharacters(regexp.continuation)}+`),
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
              closing("}"),
            ),
          )
        : /\\[dDsSwW]/,
    ...enclosed("character_class", closing("]"), ($) =>
      seq(
        field("opening", "["),
        optional(sets ? alias($._class_negation, "^") : "^"),
        optional(sets ? $.class_set_expression : $.nonempty_class_ranges),
      ),
    ),
    ...(sets ? classSetRules() : classRangesRules(unicode)),
  };
}

const regexpModes = ["ordinary", "u", "v"];

function localName(mode, name) {
  if (Object.hasOwn(regexpNumericRules, name)) mode = "ordinary";
  else if (mode === "v" && Object.hasOwn(unicodeRegexpEscapes, name))
    mode = "u";
  return contextName(`rx_${mode}`, name);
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

const regexpRules = {
  regex_literal: ($) =>
    seq(
      $._open_regex,
      choice(
        alias($._rx_close, "/"),
        seq(alias($._rx_close_with_flags, "/"), field("flags", $.regex_flags)),
      ),
    ),
  _open_regex: ($) =>
    choice(
      ...regexpModes.map((mode) =>
        seq(
          alias($[`_rx_open_${mode}`], "/"),
          field(
            "pattern",
            alias($[localName(mode, "pattern")], $.regex_pattern),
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

const outerModes = [...modes, "module"];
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
    $._parameter_decorators_start,
    $._parameter_decorators_end,
    $._decorator_end,
    $._super_decorator_end,
    $._end,
    $._iteration_separator,
    $._contextual_identifier,
  ];
}

const functionBodies = {
  // Prevent expression reuse while the parentheses may still hold parameters.
  _group_open: () => "(",
  _block_contents: ($) => seq($._state_boundary, repeat($._statement)),
  _scoped_expr: ($) => seq($._state_boundary, $._expr),
  _ended_expr: ($, end = $._end) => seq($._expr, end),
};

function addScope(name, contents) {
  for (const outer of outerModes)
    functionBodies[`${name}_from_${outer}`] = ($, end) =>
      contents($, outer, end);
  functionBodies[name] = ($) =>
    choice(
      ...outerModes.map((outer) =>
        seq($[`${name}_from_${outer}`], $[`_restore_${outer}`]),
      ),
    );
}

addScope("_object_type_scope", ($, outer) =>
  seq("{", $[`_begin_${outer}_to_ordinary`], $._object_type_contents, "}"),
);
for (const mode of modes) {
  const kind = functionKind(mode);
  functionBodies[`_open_${kind}_expression`] = ($) =>
    seq(functionHead($, mode), $[`_signature_${mode}`], block($, mode));
  functionBodies[`${kind}_expression`] = ($) =>
    seq($[`_open_${kind}_expression`], $._state_boundary);
  for (const exported of [true, false]) {
    const prefix = exported ? "_exported" : "";
    for (const required of [true, false]) {
      const binding = required ? "named" : "optional";
      const name = `${prefix}_${binding}_${kind}_declaration`;
      functionBodies[`${name}_head`] = ($) =>
        seq(
          functionHead($, mode, { required, declaration: true }),
          $[`${prefix}_signature_${mode}`],
        );
      functionBodies[name] = ($) =>
        seq($[`${name}_head`], choice(block($, mode), $._semicolon));
    }
  }
  functionBodies[`_exported_parameters_${mode}`] = ($) =>
    scopedParameters($, mode, { exported: true });
  functionBodies[`_parameter_scope_${mode}`] = ($) => parameterScope($, mode);
  const parameterRule =
    mode === "ordinary" ? "formal_parameters" : `_parameters_${mode}`;
  functionBodies[parameterRule] = ($) => scopedParameters($, mode);
  functionBodies[`_signature_${mode}`] = ($) =>
    signature($, field("parameters", parameters($, mode)));
  functionBodies[`_exported_signature_${mode}`] = ($) =>
    signature(
      $,
      field(
        "parameters",
        alias($[`_exported_parameters_${mode}`], $.formal_parameters),
      ),
    );
  functionBodies[`_function_tail_${mode}`] = ($) =>
    seq($[`_signature_${mode}`], choice(block($, mode), $._semicolon));
  addScope(`_block_${mode}`, ($, outer) =>
    seq(alias($[`_open_${outer}_to_${mode}`], "{"), $._block_contents, "}"),
  );
}
for (const mode of arrows) {
  for (const arrow of ["arrow", "generic"])
    functionBodies[`_${arrow}_parameters_${mode}`] = ($) =>
      scopedParameters($, mode, { arrow });
  addScope(`_value_${mode}`, ($, outer, end = $._end) =>
    seq($[`_begin_${outer}_to_${mode}`], $._scoped_expr, end),
  );
}

function scoped($, mode, contents) {
  return choice(
    ...outerModes.map((outer) =>
      seq(
        $[`_begin_${outer}_to_${mode}`],
        contents(outer),
        $[`_restore_${outer}`],
      ),
    ),
  );
}

function exportedScope($, contents, scopedContents = contents) {
  return choice(
    contents,
    seq($._begin_module_to_async, scopedContents, $._restore_module),
    seq($._begin_ordinary_to_async, scopedContents, $._restore_ordinary),
    seq(
      $._begin_generator_to_async_generator,
      scopedContents,
      $._restore_generator,
    ),
  );
}

function parameterScope($, mode, { accessor = false, exported = false } = {}) {
  const contents = (outer) => {
    const awaitOutside =
      exported || outer === "module" || outer.includes("async");
    const switchAwait = awaitOutside !== mode.includes("async");
    if (accessor)
      return switchAwait
        ? $._switched_accessor_parameter_contents
        : $._accessor_parameter_contents;
    return switchAwait ? $._switched_parameter_contents : $._parameter_contents;
  };
  return scoped($, mode, (outer) => seq(contents(outer), ")"));
}

function scopedParameters(
  $,
  mode,
  { arrow = "", accessor = false, exported = false } = {},
) {
  const open = seq("(", $._state_boundary);
  return seq(
    arrow
      ? choice(
          alias($[`_${arrow}_parameter_open`], "("),
          seq(open, $[`_${arrow}_parameters_start`]),
        )
      : open,
    exported || accessor
      ? parameterScope($, mode, { accessor, exported })
      : $[`_parameter_scope_${mode}`],
  );
}

function parameters($, mode) {
  return mode === "ordinary"
    ? $.formal_parameters
    : alias($[`_parameters_${mode}`], $.formal_parameters);
}

function arrowTypeParameters($, openAngle) {
  return seq(openAngle, commaList($.type_parameter), ">");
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
            alias($[`_arrow_type_parameters_${mode}`], $.type_parameters),
          ),
          field(
            "parameters",
            alias($[`_generic_parameters_${mode}`], $.formal_parameters),
          ),
        ),
        field(
          "parameters",
          alias($[`_arrow_parameters_${mode}`], $.formal_parameters),
        ),
      ),
      optional(returnAnnotation($)),
      alias($._arrow, "=>"),
    ),
  );
}

function block($, mode) {
  return field("body", alias($[`_block_${mode}`], $.statement_block));
}

const logicalOperators = [
  ["||", "??"],
  ["&&"],
  ["|"],
  ["^"],
  ["&"],
  ["==", "!=", "===", "!=="],
];
const relationalOperators = {
  comparison: ["<", "<=", ">", ">=", "in", "instanceof"],
  shift: ["<<", ">>", ">>>"],
  sum: ["+", "-"],
  product: ["*", "/", "%"],
};
const relationalLevels = Object.keys(relationalOperators);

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

function identifierName($, dotted = false) {
  const words = dotted
    ? ["await", "yield"]
    : [...reservedWords, "await", "yield"];
  return choice(
    ...(dotted
      ? [reserved("property", $.identifier), $._identifier_word]
      : [alias($.escaped_contextual_name, $.identifier), $._identifier]),
    ...words.map((word) => alias(word, $.identifier)),
    alias($.escaped_reserved_identifier, $.identifier),
  );
}

function access($, object) {
  return seq(field("object", object), $._property_access);
}

function constructorTarget($, base) {
  return field("constructor", choice(base, $._super_target));
}

function tag($, base, optionalChain = false) {
  return seq(
    field("tag", base),
    ...(optionalChain ? ["?."] : []),
    $._tag_template,
  );
}

function nonNull($, base) {
  return seq(field("expression", base), alias($._non_null, "!"));
}

function instantiate($, base) {
  return seq(
    field("expression", base),
    field(
      "type_arguments",
      alias($.instantiation_type_arguments, $.type_arguments),
    ),
  );
}

function binaryLevel($, left, names, right, precedence) {
  const operators = names.map((name) => {
    const token = field("operator", operator($, name));
    return name === "in" || name === "instanceof"
      ? boundedWord($, token)
      : token;
  });
  return prec.left(
    precedence,
    seq(
      field("left", left),
      operators.length === 1 ? operators[0] : choice(...operators),
      field("right", right),
    ),
  );
}

function logicalExpression($, right) {
  return choice(
    ...logicalOperators.map((names, index) =>
      binaryLevel($, $._binary, names, right, index + 4),
    ),
  );
}

function assertion(operand, tail) {
  return seq(field("expression", operand), tail);
}

function conditional($, consequence) {
  return seq(
    field("condition", $._binary),
    $._conditional_start,
    "?",
    field("consequence", consequence),
    ":",
    field("alternative", $._expr),
  );
}

function closedExpressions($, count) {
  return relationalLevels
    .slice(0, count)
    .map((name) => alias($[`closed_${name}`], $.binary_expression));
}

const relationalRules = {};
for (const [index, name] of relationalLevels.entries()) {
  relationalRules[`${name}_expression`] = ($) =>
    binaryLevel(
      $,
      choice(
        $._relational_operand,
        ...relationalLevels
          .slice(index)
          .map((level) => $[`_asserted_${level}`]),
        ...closedExpressions($, index),
      ),
      relationalOperators[name],
      $._relational_operand,
      index + 10,
    );
  relationalRules[`_${name}_operand`] = ($) =>
    choice(
      alias($[`${name}_expression`], $.binary_expression),
      ...(name === "product"
        ? [
            alias($.power, $.binary_expression),
            alias($.closed_power, $.binary_expression),
          ]
        : []),
      $[`_asserted_${name}`],
    );
  relationalRules[`${name}_as`] = ($) =>
    assertion($[`_${name}_operand`], $._as_tail);
  relationalRules[`${name}_satisfies`] = ($) =>
    assertion($[`_${name}_operand`], $._satisfies_tail);
  relationalRules[`_asserted_${name}`] = ($) =>
    choice(
      alias($[`${name}_as`], $.as_expression),
      alias($[`${name}_satisfies`], $.satisfies_expression),
    );
  relationalRules[`closed_${name}`] = ($) =>
    logicalExpression($, $[`_asserted_${name}`]);
}

const expressions = {
  ...relationalRules,
  _expression: ($) => choice($._ended_expr, $.sequence_expression),
  sequence_expression: ($) =>
    seq($._ended_expr, repeat1(seq(",", $._ended_expr))),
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
    choice($._relational_operand, $._relational_assertion, $.binary_expression),
  binary_expression: ($) => logicalExpression($, $._binary),
  _relational_operand: ($) =>
    prec(
      11,
      choice(
        $._power_base,
        $._asserted_operand,
        alias($.power, $.binary_expression),
        alias($.closed_power, $.binary_expression),
        ...relationalLevels.map((name) =>
          alias($[`${name}_expression`], $.binary_expression),
        ),
      ),
    ),
  _relational_assertion: ($) =>
    choice(...relationalLevels.map((name) => $[`_asserted_${name}`])),
  _asserted_operand: ($) =>
    choice($._prefix_expression, $.as_expression, $.satisfies_expression),
  as_expression: ($) => assertion($._asserted_operand, $._as_tail),
  satisfies_expression: ($) =>
    assertion($._asserted_operand, $._satisfies_tail),
  _power_base: ($) => choice($._update, $._asserted_base),
  _asserted_base: ($) =>
    choice(
      alias($.power_base_as, $.as_expression),
      alias($.power_base_satisfies, $.satisfies_expression),
    ),
  power_base_as: ($) => assertion($._power_base, $._as_tail),
  power_base_satisfies: ($) => assertion($._power_base, $._satisfies_tail),
  _open_as_tail: ($) =>
    seq(alias($._as_operator, "as"), field("type", $._assertion_type)),
  _as_tail: ($) => seq($._open_as_tail, $._type_end),
  _open_satisfies_tail: ($) =>
    seq(alias($._satisfies_operator, "satisfies"), field("type", $._open_type)),
  _satisfies_tail: ($) => seq($._open_satisfies_tail, $._type_end),
  _power_operand: ($) => choice($._unary, alias($.power, $.binary_expression)),
  power: ($) => infix($._update, "**", $._power_operand),
  closed_power: ($) =>
    infix(
      choice($._asserted_base, ...closedExpressions($, 4)),
      "**",
      $._power_operand,
    ),
  _unary: ($) => choice($._update, $._prefix_expression),
  _prefix_expression: ($) =>
    choice($.type_assertion, $.unary_expression, $.await_expression),
  _update: ($) => choice($._left_hand_side, $.update_expression),
  _left_hand_side: ($) => choice($._new, $._call, $._import_target),
  _new: ($) =>
    choice($._member, alias($.new_without_arguments, $.new_expression)),
  _member: ($) =>
    choice(
      $._primary_expression,
      alias($.super_access, $.member_expression),
      $.meta_property,
      $.new_expression,
      $.member_expression,
      $.tagged_template,
      $.non_null_expression,
      $.instantiation_expression,
    ),
  _call: ($) =>
    choice(
      $.call_expression,
      alias($.super_call, $.call_expression),
      alias($._phased_import, $.meta_property),
      $.import_call,
      alias($.call_member, $.member_expression),
      alias($.call_tag, $.tagged_template),
      alias($.call_non_null, $.non_null_expression),
      alias($.call_instantiation, $.instantiation_expression),
    ),
  _callable: ($) => choice($._member, $._call),
  _access_target: ($) =>
    choice(
      $.member_expression,
      alias($.super_access, $.member_expression),
      alias($.call_member, $.member_expression),
    ),
  _assertion_type: ($) =>
    choice($._open_type, "const", alias($.escaped_const, "const")),
  type_assertion: ($) =>
    seq(
      alias($._less_than, "<"),
      field("type", $._assertion_type),
      ">",
      field(
        "expression",
        choice(
          $._unary,
          alias($._unreachable_arrow_head, $.parenthesized_expression),
        ),
      ),
    ),
  // Match the lookahead of generic arrow parameters.
  _unreachable_arrow_head: ($) =>
    seq(alias($._generic_parameter_open, "("), $._never),
  non_null_expression: ($) => nonNull($, $._member),
  call_non_null: ($) => nonNull($, $._call),
  instantiation_expression: ($) => instantiate($, $._member),
  call_instantiation: ($) => instantiate($, choice($._call, $._import_target)),
  this: () => "this",
  super: () => "super",
  super_access: ($) => access($, $.super),
  super_call: ($) =>
    seq(field("function", $.super), field("arguments", $.arguments)),
  _left_shift: ($) => seq($._double_angle_start, $._angle),
  _left_shift_assign: ($) => seq($._double_angle_start, token.immediate(/<=/)),
  unary_expression: ($) =>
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
  await_expression: ($) => seq("await", field("argument", $._unary)),
  yield_expression: ($) =>
    seq(
      "yield",
      optional(
        seq($._restricted_operand, optional("*"), field("argument", $._expr)),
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
          alias($._divide_assign, "/="),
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
  _simple_target: ($) =>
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
      alias($.new_without_arguments, $.new_expression),
      $.tagged_template,
      alias($.call_tag, $.tagged_template),
      $.instantiation_expression,
      alias($.call_instantiation, $.instantiation_expression),
      $.call_expression,
      alias($.super_call, $.call_expression),
      alias($._phased_import, $.meta_property),
      $.import_call,
      $._access_target,
      $.non_null_expression,
      alias($.call_non_null, $.non_null_expression),
    ),
  _destructuring_target: ($) =>
    choice($.assignment_array_pattern, $.assignment_object_pattern),
  _assignment_target: ($) => choice($._simple_target, $._destructuring_target),
  _asserted_target: ($) =>
    choice(
      $._asserted_base,
      $._relational_assertion,
      $.as_expression,
      $.satisfies_expression,
      $.type_assertion,
      alias($.unreachable_yield, $.identifier),
    ),
  // Match the yield lookahead of array and object expressions.
  unreachable_yield: ($) => seq("yield", $._never),
  _assignment_element: ($) =>
    choice(
      seq(choice($._assignment_target, $._asserted_target), $._end),
      $.assignment_default,
    ),
  assignment_default: ($) =>
    prec.dynamic(1, seq(field("left", $._assignment_target), $._default)),
  assignment_rest: ($) =>
    seq(
      "...",
      field("argument", choice($._assignment_target, $._asserted_target)),
      $._end,
    ),
  ...enclosed("assignment_array_pattern", "]", ($) =>
    seq(
      $._open_bracket,
      repeat(seq(optional($._assignment_element), ",")),
      optional(choice($._assignment_element, $.assignment_rest)),
    ),
  ),
  ...enclosed("assignment_object_pattern", "}", ($) =>
    seq(
      "{",
      repeat(seq($._assignment_property, ",")),
      optional(
        choice(
          $._assignment_property,
          alias($.assignment_rest_property, $.assignment_rest),
        ),
      ),
    ),
  ),
  _assignment_property: ($) => choice($._object_shorthand, $.assignment_pair),
  _object_shorthand: ($) =>
    choice(
      $._value_identifier,
      alias($.assignment_shorthand_default, $.shorthand_assignment_pattern),
    ),
  assignment_shorthand_default: ($) =>
    seq(field("left", $._value_identifier), $._default),
  assignment_pair: ($) =>
    seq(
      field("name", $._property_name),
      ":",
      field("value", $._assignment_element),
    ),
  assignment_rest_property: ($) =>
    seq(
      "...",
      field("argument", choice($._simple_target, $._asserted_target)),
      $._end,
    ),
  conditional_expression: ($) => conditional($, $._ended_expr),
  ...enclosed("parenthesized_expression", ")", ($) =>
    seq($._group_open, $._state_boundary, $._expression),
  ),
  _property_identifier: ($) =>
    field("property", choice($._dotted_identifier_name, $._private_name)),
  _property_access: ($) =>
    choice(seq(".", $._property_identifier), $._computed_access),
  ...enclosed("_computed_access", "]", ($) =>
    seq($._open_bracket, field("property", $._expression)),
  ),
  member_expression: ($) => access($, $._member),
  call_member: ($) =>
    choice(
      access($, $._call),
      seq(
        field("object", $._callable),
        "?.",
        choice($._property_identifier, $._computed_access),
      ),
    ),
  call_expression: ($) =>
    seq(field("function", $._callable), optional("?."), $._call_arguments),
  _call_arguments: ($) =>
    choice(
      field("arguments", $.arguments),
      seq(
        field("type_arguments", $.type_arguments),
        field("arguments", $.arguments),
      ),
    ),
  ...enclosed("arguments", ")", ($) =>
    seq("(", $._state_boundary, optional(commaList($._argument))),
  ),
  _argument: ($) => choice($._ended_expr, $.spread_element),
  spread_element: ($) => seq("...", field("argument", $._ended_expr)),
  _super_constructor: ($) =>
    choice(
      alias($.super_non_null, $.non_null_expression),
      alias($.super_tag, $.tagged_template),
      alias($.super_member, $.member_expression),
    ),
  _super_target: ($) => choice($.super, $._super_constructor),
  super_non_null: ($) => nonNull($, $._super_target),
  super_tag: ($) => tag($, $._super_target),
  super_member: ($) => access($, $._super_constructor),
  new_expression: ($) =>
    seq("new", constructorTarget($, $._member), $._call_arguments),
  new_without_arguments: ($) =>
    choice(
      seq("new", field("constructor", choice($._new, $._super_target))),
      seq(
        "new",
        constructorTarget($, $._member),
        prec(
          1,
          field(
            "type_arguments",
            alias($.instantiation_type_arguments, $.type_arguments),
          ),
        ),
      ),
    ),
  _open_meta_property: ($) =>
    choice(
      seq(
        "new",
        ".",
        choice(
          "target",
          alias($.escaped_target, "target"),
          $._property_identifier,
        ),
      ),
      seq(
        "import",
        ".",
        choice("meta", alias($.escaped_meta, "meta"), $._property_identifier),
      ),
    ),
  meta_property: ($) => seq($._open_meta_property, $._state_boundary),
  _import_target: ($) => alias($._import_before_angle, "import"),
  _phased_import: ($) =>
    prec(
      1,
      seq(
        "import",
        ".",
        field("phase", choice("defer", "source")),
        $._state_boundary,
      ),
    ),
  import_call: ($) =>
    choice(
      prec(
        1,
        seq(choice("import", $._phased_import), $._import_call_arguments),
      ),
      seq(
        $._import_target,
        field("type_arguments", $.type_arguments),
        $._import_call_arguments,
      ),
    ),
  ...enclosed("_import_call_arguments", ")", ($) =>
    seq(
      "(",
      optional(
        seq(
          field("source", $._argument),
          optional(
            seq(
              ",",
              field("options", $._argument),
              repeat(seq(",", $._argument)),
            ),
          ),
          optional(","),
        ),
      ),
    ),
  ),
  ...enclosed("array", "]", ($) =>
    seq(
      $._open_bracket,
      repeat(seq(optional($._argument), ",")),
      optional($._argument),
    ),
  ),
  ...enclosed("object", "}", ($) =>
    seq(
      "{",
      optional(
        commaList(
          choice(
            $.property,
            $._object_shorthand,
            alias($.marked_shorthand_default, $.shorthand_assignment_pattern),
            alias($.object_method, $.method_definition),
            $.spread_element,
          ),
        ),
      ),
    ),
  ),
  property: ($) =>
    choice(
      seq(
        optional(objectModifiers($)),
        field("name", $._property_name),
        optional($._property_mark),
        $._property_value,
      ),
      markedShorthand($, "name"),
    ),
  _property_value: ($) => seq(":", field("value", $._ended_expr)),
  marked_shorthand_default: ($) => seq(markedShorthand($, "left"), $._default),
  // Keep != indivisible.
  _property_mark: ($) => choice("?", "!", seq("!=", $._never)),
  _object_modifier: ($) =>
    choice(
      seq(
        $._type_member_modifier_start,
        choice(
          ...typeMemberModifiers.filter(
            (word) => word !== "async" && word !== "static",
          ),
          "const",
          "default",
          seq(choice("default", "export"), repeat1($._decorator)),
        ),
      ),
      $._static_modifier,
    ),
  _object_modifiers: ($) => repeat1($._object_modifier),
  _async_object_modifiers: ($) =>
    choice(
      seq(
        optional(choice($._object_modifiers, $._async_object_modifiers)),
        $._type_member_modifier_start,
        "async",
      ),
      seq($._async_object_modifiers, $._object_modifier),
    ),
  _property_name: ($) =>
    choice(
      $._identifier_name,
      $._private_name,
      $.string,
      $._numeric_literal,
      $.computed_property_name,
    ),
  ...enclosed("computed_property_name", "]", ($) =>
    seq($._open_bracket, $._expression),
  ),
  tagged_template: ($) => tag($, $._member),
  call_tag: ($) =>
    choice(
      tag($, choice($._call, $._import_target)),
      tag($, $._callable, true),
    ),
  _tag_template: ($) =>
    seq(
      optional(field("type_arguments", $.type_arguments)),
      field("template", alias($._tagged_template, $.template_string)),
    ),
  ...enclosed("_tagged_template", "`", ($) =>
    openTemplate($, choice($.template_substitution, invalidTemplateEscape($))),
  ),
  ...enclosed("template_string", "`", ($) =>
    openTemplate($, $.template_substitution),
  ),
  template_substitution: ($) =>
    seq("$", token.immediate("{"), field("expression", $._expression), "}"),
};

function objectModifiers($) {
  return choice($._object_modifiers, $._async_object_modifiers);
}

function markedShorthand($, name) {
  const identifier = field(name, $._value_identifier);
  return choice(
    seq(objectModifiers($), identifier, optional($._property_mark)),
    seq(identifier, $._property_mark),
  );
}

function invalidTemplateEscape($) {
  return alias($._invalid_template_escape, $.invalid_escape_sequence);
}

function openTemplate($, ...alternatives) {
  const text = repeat(
    choice(alias($._template_chars, $.template_content), $._escape),
  );
  const tails = alternatives.map((part) => repeat1(seq(part, text)));
  return seq("`", text, optional(choice(...tails)));
}

function contextName(context, name) {
  return name.startsWith("_") ? `_${context}${name}` : `${context}_${name}`;
}

function forInitializerRules(rules) {
  const nodes = [
    "sequence_expression",
    "assignment_expression",
    "conditional_expression",
    "arrow_function",
    "yield_expression",
  ];
  const parts = [
    ...arrows.flatMap((mode) => [
      `_value_${mode}`,
      ...outerModes.map((outer) => `_value_${mode}_from_${outer}`),
    ]),
    "_expression",
    "_expr",
    "_ended_expr",
    "_scoped_expr",
    "_initializer",
  ];
  const copyName = (name) => contextName("no_in", name);
  const copies = {};
  for (const name of [...nodes, ...parts])
    copies[copyName(name)] = ($) => {
      const local = Object.create($);
      for (const part of parts) local[part] = $[copyName(part)];
      for (const node of nodes) local[node] = alias($[copyName(node)], $[node]);
      if (name === "conditional_expression")
        return conditional(local, $._ended_expr);
      if (name === "_ended_expr" || name.includes("_from_"))
        return rules[name](local, choice($._end, $._iteration_separator));
      return rules[name](local);
    };
  return copies;
}

function functionHead($, mode, { declaration = false, required = false } = {}) {
  const name = field("name", $._binding_identifier);
  const async = declaration
    ? $._async_declaration_head
    : alias($._async_function_modifier, "async");
  return seq(
    ...(mode.includes("async") ? [async] : []),
    boundedWord($, "function"),
    ...(mode.includes("generator") ? ["*"] : []),
    required ? name : optional(name),
  );
}

function signature($, parameters) {
  return seq(
    optional(field("type_parameters", $.type_parameters)),
    parameters,
    optional(returnAnnotation($)),
  );
}

function signatureTypeParameters($) {
  return field(
    "type_parameters",
    alias($._signature_type_parameters, $.type_parameters),
  );
}

function returnAnnotation($) {
  return field("return_type", alias($.return_annotation, $.type_annotation));
}

function requiredType($, type) {
  return choice(type, alias($._required_type_name, $.type_identifier));
}

function combinedType(left, member, precedence) {
  return prec(precedence, seq(optional(field("left", left)), member));
}

function typeMember($, operator, right) {
  return seq(operator, field("right", requiredType($, right)));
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
        choice(
          constraint,
          seq(
            $._constraint_expression_start,
            field("constraint", $._power_operand),
          ),
        ),
      ),
    ),
    optional(seq($._open_type_default, $._type_end)),
  );
}

function decoratedParameter($, decorators) {
  const trailing = seq(
    repeat($._parameter_modifier),
    choice("export", "default"),
    decorators,
  );
  return seq(
    choice(decorators, trailing),
    repeat(trailing),
    choice($.parameter_property, $._decorated_binding),
  );
}

function typePredicate($, parameter) {
  return seq(
    $._predicate_start,
    field("parameter", parameter),
    $._predicated_type,
    $._type_end,
  );
}

function standaloneDeclare($, name) {
  return seq(
    $._standalone_declare_start,
    field(name, alias(choice("declare", $.escaped_identifier), $.identifier)),
  );
}

function jumpStatement($, keyword) {
  return seq(
    keyword,
    optional(seq($._restricted_operand, field("label", $._value_identifier))),
    $._semicolon,
  );
}

function memberRules(name, tail) {
  const afterStatic = `_static_${name}`;
  return {
    [afterStatic]: ($) =>
      seq(
        optional($._member_modifiers),
        optional($._async_instance_modifiers),
        tail($),
      ),
    [name]: ($) =>
      seq(
        optional($._member_prefix),
        optional($._async_instance_modifiers),
        choice(tail($), seq("static", $[afterStatic])),
      ),
  };
}

function heritageClause($, keyword, list) {
  return seq(keyword, optional(list), $._heritage_end);
}

const declarationPrefixes = {
  plain: ($) => repeat($._declaration_modifier),
  modified: ($) => repeat($._decorated_modifier),
  decorated: ($) => $._decorated_prefix,
  split: ($) => $._split_prefix,
  split_leading: ($) => $._split_leading_prefix,
};

function declarationRules() {
  const rules = {
    _decorated_prefix: ($) =>
      seq(repeat1($._decorator), declarationPrefixes.modified($)),
    _split_prefix: ($) =>
      seq(declarationPrefixes.modified($), "default", $._decorated_prefix),
    _split_leading_prefix: ($) =>
      seq($._decorated_prefix, "default", $._decorated_prefix),
    _default_export: ($) =>
      seq(
        boundedWord($, "default"),
        choice(
          seq(
            $._default_declaration_start,
            field("declaration", $._default_declaration),
          ),
          seq(
            $._default_decorators_start,
            field("declaration", $._decorated_exported_default_declaration),
          ),
          $._default_value,
        ),
      ),
  };
  const label = (...parts) => parts.filter(Boolean).join("_");
  function variant(name, context, build) {
    const key = context ? contextName(context, name) : name;
    rules[key] ??= build;
    return ($) => (context ? alias($[key], $[name]) : $[key]);
  }

  function group(scope, form, { anonymous = false } = {}) {
    const plain = form === "plain";
    const exported = scope === "exported";
    const prefix = label(!plain && form);
    const context = (target) => label(prefix, target, anonymous && "default");
    const key = `_${context(scope) || "plain"}_declaration`;
    const reference = ($) => $[key];
    if (rules[key]) return reference;
    const choices = [];
    rules[key] = ($) => choice(...choices.map((rule) => rule($)));

    const head = declarationPrefixes[form];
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
      variant("class_declaration", prefix, ($) =>
        seq(
          plain
            ? head($)
            : choice(head($), seq(defaultHead($), optional("abstract"))),
          $._class_declaration_body,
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
    const wrap = (name, target, build) => {
      const key = `_${label(plain && "plain", target, anonymous && "default")}_${name}_body`;
      const inner = group(target, plain ? "plain" : "modified", { anonymous });
      rules[key] ??= build(inner);
      choices.push(variant(name, context(target), ($) => seq(head($), $[key])));
    };
    wrap(
      "ambient_declaration",
      scope,
      (inner) => ($) =>
        seq(
          exported ? $._exported_ambient_start : $._ambient_modifier_start,
          "declare",
          field("declaration", inner($)),
        ),
    );
    wrap("export_declaration", "exported", (inner) => {
      const after = group("exported", "decorated", { anonymous });
      return ($) =>
        seq(
          "export",
          choice(
            field("declaration", choice(inner($), after($))),
            $._export_clause,
            $._default_export,
          ),
        );
    });
    if (form === "decorated" || form === "modified")
      choices.push(
        group(scope, form === "decorated" ? "split_leading" : "split", {
          anonymous: true,
        }),
      );
    return reference;
  }
  group("", "plain");
  group("", "decorated");
  group("exported", "decorated", { anonymous: true });
  return rules;
}

const statements = {
  _statement: ($) =>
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
  _async_declaration_head: ($) =>
    seq(
      $._async_declaration_start,
      optional(alias($._async_modifier, "async")),
    ),
  _decorated_modifier: ($) =>
    seq(
      $._decorated_modifier_start,
      choice(
        ...typeMemberModifiers.filter(
          (name) => name !== "export" && name !== "declare",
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
      "static",
    ),
  _heritage_type: ($) =>
    choice(
      seq($._heritage_expression_start, $._heritage_expression),
      seq(
        $._heritage_name_start,
        choice(
          $._heritage_expression,
          prec.dynamic(
            1,
            choice(
              $._namespace_name,
              alias($.generic_heritage_type, $.generic_type),
            ),
          ),
        ),
      ),
    ),
  _heritage_expression: ($) =>
    choice(
      $._left_hand_side,
      alias($.heritage_instantiation, $.instantiation_expression),
    ),
  heritage_instantiation: ($) =>
    seq(
      field("expression", $._left_hand_side),
      field(
        "type_arguments",
        alias($.heritage_type_arguments, $.type_arguments),
      ),
    ),
  generic_heritage_type: ($) =>
    seq(
      field("name", $._namespace_name),
      field(
        "type_arguments",
        alias($.heritage_type_arguments, $.type_arguments),
      ),
    ),
  _global_declaration_body: ($) =>
    seq(
      $._global_start,
      choice("global", alias($.escaped_identifier, "global")),
      choice(field("body", $.namespace_body), $._semicolon),
    ),
  _namespace_head: ($) =>
    seq(
      boundedWord($, choice("namespace", "module")),
      $._contextual_name_start,
      field(
        "name",
        choice(
          $._namespace_name,
          alias($.private_namespace_name, $.nested_type_identifier),
        ),
      ),
    ),
  _module_head: ($) =>
    seq(
      boundedWord($, "module"),
      $._contextual_name_start,
      field("name", $.string),
      optional(seq("with", field("attributes", $.object_type))),
    ),
  _namespace_declaration_body: ($) =>
    choice(
      seq($._namespace_head, field("body", $.namespace_body)),
      seq(
        $._module_head,
        choice(field("body", $.namespace_body), $._semicolon),
      ),
    ),
  namespace_body: ($) =>
    choice(
      seq(
        alias($._open_module_to_ordinary, "{"),
        $._block_contents,
        "}",
        $._restore_module,
      ),
      seq("{", $._block_contents, "}"),
    ),
  _interface_declaration_body: ($) =>
    seq(
      boundedWord($, "interface"),
      field("name", $._declaration_type_name),
      optional(field("type_parameters", $.type_parameters)),
      repeat(choice($._interface_extends, $._implements_clause)),
      field("body", alias($._interface_body, $.object_type)),
      optional($._ambient_end),
    ),
  _interface_extends: ($) =>
    heritageClause($, $._extends_keyword, $._extended_type_list),
  ...fieldListRules("extended_type", ($) => field("extends", $._heritage_type)),
  _const_modifier: ($) => seq(boundedWord($, "const"), optional($._line_break)),
  _enum_declaration_body: ($) =>
    seq(
      optional($._const_modifier),
      boundedWord($, "enum"),
      $._contextual_name_start,
      field("name", $._binding_identifier),
      "{",
      scoped($, "ordinary", () => seq($._enum_contents, "}")),
    ),
  _enum_contents: ($) =>
    seq($._state_boundary, optional(commaList($.enum_member))),
  enum_member: ($) =>
    seq(field("name", $._property_name), optional($._initializer)),
  _decorator: ($) =>
    choice(
      seq($.decorator, $._decorator_end),
      seq(alias($.super_decorator, $.decorator), $._super_decorator_end),
    ),
  decorator: ($) => seq("@", field("expression", $._left_hand_side)),
  super_decorator: ($) => seq("@", field("expression", $.super)),
  decorated_parameter: ($) => decoratedParameter($, repeat1($._decorator)),
  _switched_decorated_parameter: ($) =>
    decoratedParameter(
      $,
      seq(
        $._parameter_decorators_start,
        repeat1($._decorator),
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
    seq($._parameter_modifier_start, choice(...typeMemberModifiers)),
  parameter_property: ($) =>
    seq(
      repeat1($._parameter_modifier),
      optional("..."),
      field("name", $._binding),
      optional("?"),
      optional(field("type", $.type_annotation)),
      optional($._initializer),
    ),
  statement_block: ($) => seq("{", $._block_contents, "}"),
  empty_statement: () => ";",
  expression_statement: ($) =>
    choice(
      seq(
        $._expression_start,
        field("expression", $._expression),
        $._semicolon,
      ),
      standaloneDeclare($, "expression"),
    ),
  labelled_statement: ($) =>
    seq(
      $._expression_start,
      field("label", $._value_identifier),
      alias($._label_colon, ":"),
      field("body", $._statement),
    ),
  _variable_statement_body: ($) =>
    seq(boundedWord($, "var"), $._optional_declarators, $._variable_end),
  _decorated_lexical_declaration_body: ($) =>
    choice(
      $._lexical_declaration_body,
      seq(field("kind", "using"), $._optional_declarators, $._variable_end),
    ),
  _lexical_declaration_body: ($) =>
    seq(
      choice(
        seq(
          boundedWord($, field("kind", choice("let", "const"))),
          $._optional_declarators,
        ),
        seq(field("kind", $._using_keyword), $._declarators),
      ),
      $._variable_end,
    ),
  _declarators: ($) =>
    seq(
      separated($.variable_declarator),
      optional(seq(",", $._declaration_end)),
    ),
  _optional_declarators: ($) => choice($._declaration_end, $._declarators),
  _variable_end: ($) => seq($._semicolon, optional($._ambient_end)),
  _using_keyword: ($) =>
    seq($._using_declaration_start, choice("using", seq("await", "using"))),
  variable_declarator: ($) => declarator($, false),
  _initializer: ($) => seq("=", field("value", $._ended_expr)),
  _binding: ($) =>
    choice($._binding_identifier, $.array_pattern, $.object_pattern),
  _binding_element: ($) => choice($._binding, $.assignment_pattern),
  assignment_pattern: ($) => seq(field("left", $._binding), $._default),
  _default: ($) => seq("=", field("right", $._ended_expr)),
  ...enclosed("array_pattern", "]", ($) => {
    const element = optional(choice($._binding_element, $.rest_pattern));
    return seq($._open_bracket, repeat(seq(element, ",")), element);
  }),
  ...enclosed("object_pattern", "}", ($) =>
    seq("{", optional(commaList(choice($._binding_property, $.rest_property)))),
  ),
  _binding_property: ($) =>
    choice(
      $._binding_identifier,
      $.shorthand_assignment_pattern,
      $.pair_pattern,
    ),
  _binding_identifier: ($) =>
    choice(
      alias($.escaped_contextual_name, $.identifier),
      $._identifier,
      ...["await", "yield"].map((word) => alias(word, $.identifier)),
    ),
  shorthand_assignment_pattern: ($) =>
    seq(field("left", $._binding_identifier), $._default),
  rest_property: ($) => seq("...", field("argument", $._binding_property)),
  pair_pattern: ($) =>
    seq(
      field("name", $._property_name),
      ":",
      field("value", $._binding_element),
    ),
  rest_pattern: ($) => seq("...", field("argument", $._binding_element)),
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
    ),
  _parameter_contents: ($) =>
    seq($._state_boundary, optional(commaList($._parameter))),
  _accessor_parameter_contents: ($) =>
    seq($._state_boundary, optional($._accessor_parameter_list)),
  ...fieldListRules("accessor_parameter", ($) =>
    field("parameter", $._parameter),
  ),
  _switched_parameter_contents: ($) =>
    seq($._state_boundary, optional(commaList($._switched_parameter))),
  _switched_accessor_parameter_contents: ($) =>
    seq($._state_boundary, optional($._switched_accessor_parameter_list)),
  ...fieldListRules("switched_accessor_parameter", ($) =>
    field("parameter", $._switched_parameter),
  ),
  _accessor_parameters: ($) =>
    scopedParameters($, "ordinary", { accessor: true }),
  _arrow_head: ($) => arrowHead($, "ordinary"),
  _async_arrow_head: ($) =>
    seq(alias($._async_modifier, "async"), arrowHead($, "async")),
  arrow_function: ($) =>
    choice(
      ...["ordinary", "async"].map((mode) =>
        seq(
          mode === "async" ? $._async_arrow_head : $._arrow_head,
          choice(block($, mode), field("body", $[`_value_${mode}`])),
        ),
      ),
    ),
  _class_name: ($) =>
    choice(
      $._binding_identifier,
      alias($._implements_class_name, $.identifier),
    ),
  _class_head: ($) =>
    seq(
      boundedWord($, "class"),
      optional(field("name", $._class_name)),
      optional(field("type_parameters", $.type_parameters)),
      repeat(choice($._class_extends, $._implements_clause)),
      field("body", $.class_body),
    ),
  _class_declaration_body: ($) =>
    seq($._class_head, $._state_boundary, optional($._ambient_end)),
  _class_expression_prefix: ($) =>
    seq(
      $._decorator,
      repeat(
        choice(
          $._decorator,
          $._decorated_modifier,
          seq($._ambient_modifier_start, "declare"),
          "export",
          "default",
        ),
      ),
    ),
  _open_class_expression: ($) =>
    seq(optional($._class_expression_prefix), $._class_head),
  class_expression: ($) => seq($._open_class_expression, $._state_boundary),
  _class_extends: ($) =>
    heritageClause($, $._extends_keyword, $._heritage_list),
  ...fieldListRules("heritage", ($) =>
    seq(
      $._heritage_expression_start,
      field("heritage", $._left_hand_side),
      optional(
        field(
          "type_arguments",
          alias($.heritage_type_arguments, $.type_arguments),
        ),
      ),
    ),
  ),
  _implements_clause: ($) =>
    heritageClause($, boundedWord($, "implements"), $._implemented_type_list),
  ...fieldListRules("implemented_type", ($) =>
    field("implements", $._heritage_type),
  ),
  class_body: ($) => seq("{", $._class_body_tail),
  _class_body_tail: ($) =>
    seq(
      repeat(
        choice(
          ";",
          seq(
            choice(
              $.class_field,
              $.method_definition,
              $.static_method,
              $.class_static_block,
            ),
            $._state_boundary,
          ),
          seq(
            alias($.class_index_signature, $.index_signature),
            choice(",", $._semicolon),
          ),
        ),
      ),
      "}",
    ),
  _member_modifiers: ($) => repeat1($._instance_modifier),
  _member_prefix: ($) =>
    choice(
      $._member_modifiers,
      seq(repeat1($._decorator), optional($._member_modifiers)),
    ),
  ...memberRules("class_static_block", ($) => seq("static", block($, "async"))),
  _class_field_tail: ($) =>
    choice(
      seq(
        field("name", $._property_name),
        optional(choice("?", alias($._non_null, "!"))),
        optional(field("type", $.type_annotation)),
        optional(seq("=", field("value", $._value_ordinary))),
        $._semicolon,
      ),
      seq(standaloneDeclare($, "name"), choice("?", alias($._non_null, "!"))),
    ),
  ...memberRules("class_field", ($) => $._class_field_tail),
  ...memberRules("class_index_signature", ($) => $._index_signature_tail),
  _instance_modifier: ($) =>
    choice(
      $._readonly_modifier,
      seq(
        $._modifier_start,
        choice(
          ...leadingTypeParameterModifiers.filter((word) => word !== "async"),
          "default",
          "export",
          "in",
        ),
      ),
      seq(
        $._modifier_start,
        choice("default", "export"),
        repeat1($._decorator),
      ),
    ),
  _accessor_method_tail: ($) =>
    seq($._accessor_signature, choice(block($, "ordinary"), $._semicolon)),
  _constructor_head: ($) =>
    seq(
      $._constructor_start,
      field("name", choice(alias("constructor", $.identifier), $.string)),
    ),
  method_definition: ($) =>
    seq(
      optional($._member_prefix),
      choice($._method, seq($._async_instance_modifiers, $._async_method)),
    ),
  static_method: ($) =>
    seq(
      optional($._member_prefix),
      choice(
        seq("static", alias($.static_method_body, $.method_definition)),
        seq(
          $._async_instance_modifiers,
          "static",
          alias($.async_static_method_body, $.method_definition),
        ),
      ),
    ),
  static_method_body: ($) =>
    seq(
      optional($._member_modifiers),
      choice($._method, seq($._async_instance_modifiers, $._async_method)),
    ),
  async_static_method_body: ($) =>
    seq(
      optional($._member_modifiers),
      optional($._async_instance_modifiers),
      $._async_method,
    ),
  _method: ($) =>
    choice(
      seq($._method_name, $._function_tail_ordinary),
      seq("*", $._method_name, $._function_tail_generator),
      $._special_method,
    ),
  _async_method: ($) =>
    choice(
      seq($._method_name, $._function_tail_async),
      seq("*", $._method_name, $._function_tail_async_generator),
      $._special_method,
    ),
  _method_name: ($) => seq(field("name", $._property_name), optional("?")),
  _special_method: ($) =>
    choice(
      seq(
        choice("get", "set"),
        field("name", $._property_name),
        $._accessor_method_tail,
      ),
      seq($._constructor_head, $._function_tail_ordinary),
    ),
  _async_instance_modifiers: ($) => {
    const async = alias($._async_modifier, "async");
    return seq(async, repeat(choice($._instance_modifier, async)));
  },
  object_method: ($) => {
    const property = field("name", $._property_name);
    const name = seq(property, optional($._property_mark));
    const method = (mode) => seq($[`_signature_${mode}`], block($, mode));
    return choice(
      seq(
        optional($._object_modifiers),
        choice(
          seq(name, method("ordinary")),
          seq("*", name, method("generator")),
        ),
      ),
      seq(
        $._async_object_modifiers,
        choice(
          seq(name, method("async")),
          seq("*", name, method("async_generator")),
        ),
      ),
      seq(
        optional(objectModifiers($)),
        choice("get", "set"),
        property,
        $._accessor_signature,
        block($, "ordinary"),
      ),
    );
  },
  // Keep the semicolon visible after a closing delimiter during recovery.
  _statement_argument: ($) =>
    seq(
      $._restricted_operand,
      field(
        "argument",
        choice($._expression, $.array, $.object, $.parenthesized_expression),
      ),
      $._semicolon,
    ),
  return_statement: ($) =>
    seq("return", choice($._semicolon, $._statement_argument)),
  throw_statement: ($) =>
    seq(
      "throw",
      choice(
        $._statement_argument,
        standaloneDeclare($, "argument"),
        prec.right(seq($._line_break, optional(";"))),
      ),
    ),
  break_statement: ($) => jumpStatement($, "break"),
  continue_statement: ($) => jumpStatement($, "continue"),
  debugger_statement: ($) => seq("debugger", $._semicolon),
  _condition: ($) => seq("(", field("condition", $._expression), ")"),
  if_statement: ($) =>
    prec.right(
      seq(
        "if",
        $._condition,
        field("consequence", $._statement),
        optional(seq("else", field("alternative", $._statement))),
      ),
    ),
  while_statement: ($) =>
    seq("while", $._condition, field("body", $._statement)),
  _with_head: ($) => seq("with", "(", field("object", $._expression), ")"),
  with_statement: ($) => seq($._with_head, field("body", $._statement)),
  do_statement: ($) =>
    seq(
      "do",
      field("body", $._statement),
      $._do_while,
      $._condition,
      choice(";", $._do_semicolon),
    ),
  _do_while: ($) => choice("while", $._unreachable_statement),
  // Share statement-list states after a do body.
  _unreachable_statement: ($) =>
    seq(
      choice(
        "{",
        "with",
        $._ambient_modifier_start,
        $._async_declaration_start,
        $._declaration_modifier_start,
        $._global_start,
        $._expression_start,
        $._standalone_declare_start,
        $._using_declaration_start,
      ),
      $._never,
    ),
  _for_declaration_keyword: ($) =>
    choice(boundedWord($, choice("var", "let", "const")), $._using_keyword),
  _for_expression: ($) =>
    seq(optional($._expression_start), $._no_in_expression),
  for_declarator: ($) => declarator($, true),
  _for_declaration: ($) => forDeclaration($, false),
  for_statement: ($) => seq($._for_head, field("body", $._statement)),
  _for_head: ($) =>
    seq(
      "for",
      "(",
      $._for_initializer,
      $._for_condition,
      optional(field("update", $._expression)),
      ")",
    ),
  _for_initializer: ($) =>
    seq(
      optional(
        field("initializer", choice($._for_declaration, $._for_expression)),
      ),

      ";",
    ),
  _for_condition: ($) => seq(optional(field("condition", $._expression)), ";"),
  for_in_statement: ($) => seq($._for_in_head, field("body", $._statement)),
  _for_in_head: ($) =>
    seq("for", "(", iterationTarget($, $._for_declaration), $._in_source, ")"),
  for_of_statement: ($) => seq($._for_of_head, field("body", $._statement)),
  _for_of_head: ($) =>
    seq("for", optional("await"), "(", $._for_of_iteration, ")"),
  _for_of_iteration: ($) =>
    choice(
      seq(iterationTarget($, forDeclaration($, true)), $._of_source),
      seq(
        field("left", $._for_declaration_keyword),
        "of",
        field("right", $._value_identifier),
      ),
    ),
  _in_source: ($) => seq(boundedWord($, "in"), field("right", $._expression)),
  _of_source: ($) => seq(boundedWord($, "of"), field("right", $._ended_expr)),
  _switch_head: ($) => seq("switch", "(", field("value", $._expression), ")"),
  switch_statement: ($) =>
    seq(
      $._switch_head,
      "{",
      repeat(choice($.switch_case, $.switch_default)),
      "}",
    ),
  switch_case: ($) =>
    seq(
      boundedWord($, "case"),
      field("value", $._expression),
      ":",
      repeat($._statement),
    ),
  switch_default: ($) => seq("default", ":", repeat($._statement)),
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
  _catch_head: ($) =>
    seq(
      "catch",
      optional(
        seq(
          "(",
          field("parameter", $._binding),
          optional(field("type", $.type_annotation)),
          optional($._initializer),
          ")",
        ),
      ),
    ),
  catch_clause: ($) => seq($._catch_head, field("body", $.statement_block)),
  finally_clause: ($) => seq("finally", field("body", $.statement_block)),
};

function declarator($, forInitializer) {
  return seq(
    field("name", $._binding),
    optional(alias($._non_null, "!")),
    optional(field("type", $.type_annotation)),
    optional(forInitializer ? $._no_in_initializer : $._initializer),
  );
}

function forDeclaration($, beforeOf) {
  const list = separated(alias($.for_declarator, $.variable_declarator));
  return seq(
    $._for_declaration_keyword,
    beforeOf ? list : optional(seq(list, optional(","))),
  );
}

function iterationTarget($, declaration) {
  return field(
    "left",
    choice(
      declaration,
      prec.dynamic(1, $._destructuring_target),
      $._for_expression,
    ),
  );
}

const types = {
  _open_type_annotation: ($) => seq(":", $._open_type),
  type_annotation: ($) => seq($._open_type_annotation, $._type_end),
  _declaration_type_name: ($) =>
    choice(
      reserved("contextual_identifier", alias($.identifier, $.type_identifier)),
      alias($._contextual_identifier, $.type_identifier),
      $._contextual_type_name,
    ),
  _reference_name: ($) =>
    choice(
      alias($.escaped_contextual_name, $.type_identifier),
      alias($.identifier, $.type_identifier),
      $._contextual_type_name,
      alias($._contextual_identifier, $.type_identifier),
      ...["await", "yield"].map((word) => alias(word, $.type_identifier)),
    ),
  _contextual_type_name: ($) =>
    choice(
      alias($._unicode_identifier, $.type_identifier),
      alias($.escaped_identifier, $.type_identifier),
      ...contextualNames.map((word) => alias(word, $.type_identifier)),
      alias($._async_modifier, $.type_identifier),
    ),
  _qualified_name: ($) =>
    choice(
      $._reference_name,
      alias("function", $.type_identifier),
      $._private_name,
      alias(
        choice(
          $._reserved_type_identifier,
          $.escaped_reserved_identifier,
          $._conditional_extends,
        ),
        $.type_identifier,
      ),
      seq(
        $._type_parameter_modifier_start,
        alias(
          choice(...leadingTypeParameterModifiers, "static", "in", "export"),
          $.type_identifier,
        ),
      ),
      $.nested_type_identifier,
    ),
  nested_type_identifier: ($) =>
    seq(
      field(
        "module",
        choice($._qualified_name, $._type_keyword_name, $.import_type),
      ),
      ".",
      field("name", $._member_type_name),
    ),
  _type_keyword_name: ($) =>
    choice(
      ...qualifiedTypeKeywords.map((word) => alias(word, $.type_identifier)),
      alias($._type_operator_word, $.type_identifier),
    ),
  _type_operator_word: () => choice("readonly", "keyof", "infer", "unique"),
  _member_type_name: ($) => choice($._type_property, $._private_name),
  _type_property: ($) =>
    choice(
      $._reference_name,
      ...reservedWords.map((word) => alias(word, $.type_identifier)),
      alias($.escaped_reserved_identifier, $.type_identifier),
    ),
  _unreserved_type_name: ($) =>
    choice($._declaration_type_name, moduleAwait($, $.type_identifier)),
  _entity_name: ($) =>
    choice(
      $._unreserved_type_name,
      alias("require", $.type_identifier),
      alias($.nested_entity_name, $.nested_type_identifier),
    ),
  nested_entity_name: ($) =>
    seq(
      field("module", $._entity_name),
      ".",
      field("name", $._unreserved_type_name),
    ),
  _namespace_name: ($) =>
    choice(
      $._reference_name,
      $._type_keyword_name,
      alias($.nested_namespace_name, $.nested_type_identifier),
    ),
  private_namespace_name: ($) =>
    choice(
      seq(
        field("module", $._namespace_name),
        ".",
        field("name", $._private_name),
      ),
      seq(
        field(
          "module",
          alias($.private_namespace_name, $.nested_type_identifier),
        ),
        ".",
        field("name", choice($._type_property, $._private_name)),
      ),
    ),
  nested_namespace_name: ($) =>
    seq(
      field("module", $._namespace_name),
      ".",
      field("name", $._type_property),
    ),
  _open_type: ($) => requiredType($, $._open_list_type),
  _type: ($) => seq($._open_type, $._type_end),
  _list_type: ($) => seq($._open_list_type, $._type_end),
  _open_list_type: ($) => choice($._non_conditional_type, $.conditional_type),
  _non_conditional_type: ($) =>
    choice($._union, $.function_type, $.constructor_type),
  _union: ($) => choice($._intersection, $.union_type),
  _intersection: ($) => choice($._prefix_type, $.intersection_type),
  _prefix_type: ($) =>
    choice(
      prec.right($._postfix_type),
      $.optional_type,
      $.type_operator,
      $.infer_type,
    ),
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
      alias($.postfix_type_operator, $.type_operator),
      alias($.nullability_operator, $.type_operator),
      $.tuple_type,
      $.object_type,
      $.mapped_type,
      $.type_query,
      $.template_literal_type,
      alias($.this_predicate, $.type_predicate),
      alias($._asserted_parameter, $.asserts_predicate),
      $.asserts_predicate,
    ),
  // Keep ** indivisible.
  predefined_type: ($) =>
    choice("*", seq("**", $._never), "void", ...qualifiedTypeKeywords),
  literal_type: ($) =>
    choice(
      $.string,
      $.boolean,
      $.null,
      $._numeric_literal,
      seq(alias($._minus, "-"), $._numeric_literal),
    ),
  this_type: () => "this",
  parenthesized_type: ($) => seq("(", $._state_boundary, $._type, ")"),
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
  union_type: ($) => combinedType($._union, $._union_member, 1),
  _union_member: ($) => typeMember($, "|", $._intersection),
  intersection_type: ($) =>
    combinedType($._intersection, $._intersection_member, 2),
  _intersection_member: ($) => typeMember($, "&", $._prefix_type),
  _conditional_type_check: ($) =>
    seq(
      field("check", $._union),
      alias($._conditional_extends, "extends"),
      field("extends", requiredType($, $._non_conditional_type)),
      $._conditional_start,
      "?",
    ),
  _conditional_type_consequence: ($) => seq(field("consequence", $._type), ":"),
  conditional_type: ($) =>
    seq(
      $._conditional_type_check,
      $._conditional_type_consequence,
      field("alternative", $._type),
    ),
  postfix_type_operator: ($) =>
    seq(
      field("type", $._postfix_type),
      field("operator", alias($._non_null, "!")),
    ),
  nullability_operator: ($) =>
    seq(field("operator", choice("?", "!")), $._type_operand),
  type_operator: ($) => seq($._type_operator_keyword, $._type_operand),
  _type_operator_keyword: ($) =>
    choice(
      field("operator", choice("keyof", "unique")),
      seq(optional($._readonly_start), field("operator", "readonly")),
    ),
  _type_operand: ($) =>
    field(
      "type",
      choice(
        requiredType($, $._prefix_type),
        alias($._operator_new_name, $.type_identifier),
      ),
    ),
  type_query: ($) =>
    seq(
      "typeof",
      $._query_name_start,
      choice(
        seq(
          field("name", choice($._query_name, $._import_query_name)),
          optional($._attached_type_argument_field),
        ),
        seq(
          field(
            "name",
            choice(
              $._query_name,
              alias($.import_query_member, $.member_expression),
            ),
          ),
          ".",
          choice($._attached_type_argument_field, $._type_end),
        ),
      ),
    ),
  _query_name: ($) =>
    choice(
      $._identifier,
      alias($._type_query_identifier, $.identifier),
      $._private_name,
      $.this,
      alias($.query_member, $.member_expression),
    ),
  query_member: ($) =>
    seq(field("object", $._query_name), ".", $._property_identifier),
  _import_query_name: ($) =>
    choice($.import_type, alias($.import_query_member, $.member_expression)),
  import_query_member: ($) =>
    seq(
      field(
        "object",
        choice(
          $.import_type,
          alias($.import_query_member, $.member_expression),
        ),
      ),
      ".",
      $._property_identifier,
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
      field("name", $._reference_name),
      optional(
        choice(
          $._infer_end,
          seq(
            alias($._infer_extends, "extends"),
            field("constraint", requiredType($, $._non_conditional_type)),
          ),
        ),
      ),
    ),
  ...enclosed("template_literal_type", "`", ($) =>
    openTemplate($, $.template_type_substitution, invalidTemplateEscape($)),
  ),
  template_type_substitution: ($) =>
    seq("$", token.immediate("{"), field("type", $._type), "}"),
  ...enclosed("tuple_type", "]", ($) =>
    seq(
      $._open_bracket,
      optional(
        commaList(
          choice(
            seq($._type_list_start, choice($._list_type, $.rest_type)),
            $.named_tuple_member,
          ),
        ),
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
      field(
        "type",
        choice(
          $.type_annotation,
          alias($._rest_type_annotation, $.type_annotation),
        ),
      ),
    ),
  _rest_type_annotation: ($) => seq(":", $.rest_type),
  _signature_tail: ($) =>
    seq(
      field("parameters", alias($._signature_parameters, $.formal_parameters)),
      "=>",
      field("return_type", $._return_type),
    ),
  _signature_parameters: ($) =>
    seq(
      "(",
      $._state_boundary,
      scoped($, "ordinary", () => seq($._parameter_contents, ")")),
    ),
  function_type: ($) =>
    seq(
      choice(signatureTypeParameters($), $._function_type_start),
      $._signature_tail,
    ),
  _constructor_type_start: ($) =>
    seq(
      optional(seq(optional($._type_parameter_modifier_start), "abstract")),
      "new",
    ),
  constructor_type: ($) =>
    seq(
      $._constructor_type_start,
      optional(signatureTypeParameters($)),
      $._signature_tail,
    ),
  _return_type: ($) =>
    choice(
      seq($._open_return_type, $._type_end),
      alias($.signature_predicate, $.type_predicate),
    ),
  type_predicate: ($) => typePredicate($, $._value_identifier),
  signature_predicate: ($) => typePredicate($, $._binding_identifier),
  this_predicate: ($) =>
    seq(field("parameter", $.this), $._predicated_type, $._type_end),
  _predicated_type: ($) =>
    seq(alias($._same_line_is, "is"), field("type", $._open_type)),
  _asserted_parameter: ($) =>
    seq(
      $._asserts_start,
      "asserts",
      field("parameter", choice($._binding_identifier, $.this)),
    ),
  asserts_predicate: ($) =>
    seq($._asserted_parameter, boundedWord($, "is"), field("type", $._type)),
  return_annotation: ($) =>
    seq(":", choice(seq($._open_return_type, $._type_end), $.type_predicate)),
  _open_return_type: ($) => seq($._return_type_start, $._open_type),
  object_type: ($) => $._object_type_scope,
  _object_type_contents: ($) =>
    seq(
      $._state_boundary,
      repeat(
        choice(
          seq($._type_member, choice(",", ";", $._line_break_asi)),
          alias($.type_accessor_definition, $.method_signature),
        ),
      ),
      optional($._type_member),
    ),
  _interface_body: ($) => seq("{", $._object_type_contents, "}"),
  _type_member: ($) =>
    choice(
      $.index_signature,
      $.property_signature,
      $.method_signature,
      $.call_signature,
      $.construct_signature,
    ),
  property_signature: ($) => {
    const type = field("type", $.type_annotation);
    return choice(
      seq(
        optional($._type_member_modifiers),
        choice(
          field("name", $._property_name),
          seq(
            field("name", $._property_name),
            choice(seq("?", optional(type)), type),
            optional($._initializer),
          ),
          seq(field("name", $.computed_property_name), $._initializer),
          seq(field("name", $._property_name), $._line_break, $._initializer),
        ),
      ),
      seq(
        $._initialized_accessor_name_start,
        field(
          "name",
          alias(choice("get", "set", $.escaped_identifier), $.identifier),
        ),
        $._initializer,
      ),
    );
  },
  method_signature: ($) =>
    seq(
      optional($._type_member_modifiers),
      choice(
        seq(
          field("name", $._property_name),
          optional("?"),
          $._member_signature,
        ),
        $._type_accessor,
      ),
    ),
  _type_accessor: ($) =>
    seq(
      choice("get", "set"),
      $._accessor_end,
      field("name", $._property_name),
      $._accessor_signature,
    ),
  type_accessor_definition: ($) =>
    seq(
      optional($._type_member_modifiers),
      $._type_accessor,
      block($, "ordinary"),
    ),
  _member_signature: ($) =>
    signature($, field("parameters", $.formal_parameters)),
  call_signature: ($) => $._member_signature,
  construct_signature: ($) =>
    seq(alias($._construct_new, "new"), $._member_signature),
  _accessor_signature: ($) => signature($, $._accessor_parameters),
  _type_member_modifiers: ($) =>
    choice(
      repeat1($._type_member_modifier),
      seq(
        repeat($._type_member_modifier),
        $._static_modifier,
        repeat($._type_member_modifier),
      ),
    ),
  _type_member_modifier: ($) =>
    seq(
      $._type_member_modifier_start,
      choice($._type_member_modifier_word, "const", "default"),
    ),
  _type_member_modifier_word: () => choice(...typeMemberModifiers),
  _static_modifier: ($) => seq($._static_modifier_start, "static"),
  _readonly_modifier: ($) => seq($._readonly_start, "readonly"),
  index_signature: ($) =>
    seq(optional($._type_member_modifiers), $._index_signature_tail),
  _index_signature_tail: ($) =>
    seq(
      alias($._declared_index_bracket, "["),
      optional($._accessor_parameter_list),
      "]",
      optional(field("type", $.type_annotation)),
    ),
  mapped_type: ($) =>
    seq(
      $._mapped_type_start,
      "{",
      $._mapped_member,
      optional(seq(choice(";", $._line_break_asi), $._object_type_contents)),
      "}",
    ),
  _mapped_name: ($) =>
    choice(
      seq(
        optional("readonly"),
        $._open_bracket,
        field("name", $._reference_name),
      ),
      seq(
        choice("+", "-"),
        "readonly",
        $._open_bracket,
        field("name", $._member_type_name),
      ),
    ),
  _mapped_member: ($) =>
    seq(
      $._mapped_name,
      $._mapped_source,
      optional($._mapped_optional),
      optional(field("type", $.type_annotation)),
    ),
  _mapped_optional: () => seq(optional(choice("+", "-")), "?"),
  _mapped_source: ($) =>
    seq(
      boundedWord($, "in"),
      field("source", $._type),
      optional(seq(boundedWord($, "as"), field("alias", $._type))),
      "]",
    ),
  generic_type: ($) =>
    choice(
      seq(
        field("name", choice($._qualified_name, $.import_type)),
        $._attached_type_argument_field,
      ),
      seq(
        field("name", choice($._qualified_name, $._type_keyword_name)),
        ".",
        choice($._attached_type_argument_field, $._type_end),
      ),
    ),
  _attached_type_argument_field: ($) =>
    field("type_arguments", alias($.attached_type_arguments, $.type_arguments)),
  _expression_type_list: ($) => commaList($._expression_type_argument),
  _expression_type_argument: ($) =>
    seq($._type_argument_start, $._open_list_type, $._type_end),
  _type_argument_list: ($) => commaList($._type_argument),
  _type_argument: ($) =>
    seq($._type_list_start, $._open_list_type, $._type_end),
  attached_type_arguments: ($) =>
    seq(alias($._attached_angle, "<"), optional($._type_argument_list), ">"),
  ...enclosed("type_arguments", ">", ($) =>
    openTypeArguments($, seq(alias($._angle, "<"), $._never)),
  ),
  heritage_type_arguments: ($) =>
    seq(openTypeArguments($, alias($._less_than, "<")), ">"),
  instantiation_type_arguments: ($) =>
    seq($._open_type_arguments, $._instantiation_end, ">"),
  ...enclosed("type_parameters", ">", ($) =>
    seq(alias($._less_than, "<"), optional(commaList($.type_parameter))),
  ),
  _signature_type_parameters: ($) =>
    seq(
      alias($._less_than, "<"),
      optional(commaList(alias($.signature_type_parameter, $.type_parameter))),
      ">",
    ),
  _arrow_type_parameters_ordinary: ($) =>
    arrowTypeParameters($, alias($._less_than, "<")),
  _arrow_type_parameters_async: ($) =>
    arrowTypeParameters(
      $,
      choice(alias($._less_than, "<"), alias($._committed_type_angle, "<")),
    ),
  _type_parameter_modifier_prefix: ($) =>
    choice($._type_parameter_modifier_start, $._binding_modifier_start),
  _type_parameter_modifier: ($) =>
    choice(
      $._readonly_modifier,
      seq(
        $._type_parameter_modifier_prefix,
        choice(...leadingTypeParameterModifiers, "static", "in", "export"),
      ),
    ),
  signature_type_parameter: ($) =>
    seq(
      repeat($._type_parameter_modifier),
      typeParameterBody($, $._reference_name, true),
    ),
  type_parameter: ($) =>
    seq(repeat($._type_parameter_modifier), $._type_parameter_body),
  _type_parameter_body: ($) =>
    typeParameterBody(
      $,
      choice(
        reserved(
          "contextual_identifier",
          alias($.identifier, $.type_identifier),
        ),
        alias($._contextual_identifier, $.type_identifier),
        $._contextual_type_name,
        $._asserts_type_name,
      ),
    ),
  _open_type_default: ($) => seq("=", field("default", $._open_type)),
  _asserts_type_name: ($) =>
    seq($._asserts_start, alias("asserts", $.type_identifier)),
  _type_alias_declaration_body: ($) =>
    seq(
      boundedWord($, "type"),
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
  _escaped_parameter_this: ($) => alias($.escaped_this, "this"),
};

function moduleAwait($, name) {
  return seq(
    $._module_await_start,
    alias(choice("await", $.escaped_contextual_name), name),
  );
}

function phaseImport($, phase, clause) {
  return seq(
    field("phase", phase),
    choice(
      field("source", $.string),
      seq($._phase_expression_start, field("source", $._expression)),
      seq(field("clause", clause), $._from_source),
    ),
  );
}

function specifierName($, name) {
  return choice(name, alias($.escaped_type, $.identifier));
}

function escapedAsSpecifier($, binding, renamed) {
  const as = alias($.escaped_as, "as");
  const name = alias($.escaped_as, $.identifier);
  const word = alias(choice("type", $.escaped_type), $.identifier);
  return choice(
    seq(field("name", word), as, field("alias", choice(binding, name))),
    seq($._type_only_modifier, field("name", name), optional(renamed)),
    seq(
      $._type_only_modifier,
      field("name", choice(alias("as", $.identifier), name)),
      as,
      field("alias", binding),
    ),
  );
}

const modules = {
  _type_only_modifier: ($) => choice("type", alias($.escaped_type, "type")),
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
      field("name", $._unreserved_name),
      "=",
      field("value", choice($._entity_name, $.external_module_reference)),
      $._semicolon,
    ),
  external_module_reference: ($) =>
    seq("require", "(", field("source", $._module_specifier), ")"),
  _module_specifier: ($) =>
    choice($.string, seq($._module_expression_start, $._expression)),
  _exported_module_specifier: ($) =>
    choice(
      $.string,
      seq(
        $._module_expression_start,
        choice(
          $._exported_expr,
          alias($._exported_sequence, $.sequence_expression),
        ),
      ),
    ),
  _exported_expr: ($) =>
    exportedScope($, $._ended_expr, seq($._scoped_expr, $._end)),
  _exported_sequence: ($) =>
    seq($._exported_expr, repeat1(seq(",", $._exported_expr))),
  import_clause: ($) => choice($.namespace_import, $._named_or_default_import),
  _named_or_default_import: ($) =>
    choice(
      $._unreserved_name,
      $.named_imports,
      seq($._unreserved_name, ",", choice($.namespace_import, $.named_imports)),
    ),
  namespace_import: ($) =>
    seq("*", boundedWord($, "as"), field("alias", $._unreserved_name)),
  named_imports: ($) => seq("{", optional(commaList($.import_specifier)), "}"),
  import_specifier: ($) =>
    choice(
      seq(
        optional($._type_only_modifier),
        choice(
          field("name", specifierName($, $._import_binding_name)),
          seq(field("name", specifierName($, $._export_name)), $._import_alias),
        ),
      ),
      escapedAsSpecifier($, $._import_binding_name, $._import_alias),
    ),
  _import_alias: ($) =>
    seq(boundedWord($, "as"), field("alias", $._import_binding_name)),
  _unreserved_name: ($) =>
    choice($._value_identifier, moduleAwait($, $.identifier)),
  _import_binding_name: ($) => choice($._unreserved_name, $._private_name),
  _export_name: ($) => choice($._identifier_name, $._private_name, $.string),
  import_attributes: ($) => seq("with", $._attribute_list),
  _export_attributes: ($) =>
    seq(alias($._export_with, "with"), exportedScope($, $._attribute_list)),
  ...enclosed("_attribute_list", "}", ($) =>
    seq("{", optional(commaList($.import_attribute))),
  ),
  import_attribute: ($) => seq(field("key", $._export_name), $._property_value),
  _default_declaration: ($) =>
    choice(
      ...modes.map((mode) => {
        const name = `${functionKind(mode)}_declaration`;
        return alias($[`_exported_optional_${name}`], $[name]);
      }),
      alias($.default_class, $.class_declaration),
      alias($._interface_declaration_body, $.interface_declaration),
    ),
  _default_value: ($) =>
    seq(
      $._default_expression_start,
      field("value", $._exported_expr),
      $._semicolon,
    ),
  default_class: ($) =>
    seq(optional("abstract"), $._class_head, $._state_boundary),
  _export_clause: ($) =>
    choice(
      seq("=", field("value", $._exported_expr), $._semicolon),
      seq(
        "as",
        boundedWord($, "namespace"),
        field("name", $._unreserved_name),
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
      boundedWord($, "from"),
      field("source", $._exported_module_specifier),
      optional(
        field("attributes", alias($._export_attributes, $.import_attributes)),
      ),
    ),
  namespace_export: ($) => seq("*", optional($._export_alias)),
  named_exports: ($) => seq("{", optional(commaList($.export_specifier)), "}"),
  export_specifier: ($) =>
    choice(
      seq(
        optional($._type_only_modifier),
        field("name", specifierName($, $._export_name)),
        optional($._export_alias),
      ),
      escapedAsSpecifier($, $._export_name, $._export_alias),
    ),
  _export_alias: ($) =>
    seq(boundedWord($, "as"), field("alias", $._export_name)),
};

export default grammar({
  name: "typescript",
  word: ($) => $.identifier,
  reserved: {
    global: () => reservedWords,
    property: () => [],
    contextual_identifier: () => [...reservedWords, "await", "yield"],
  },
  inline: ($) => [
    $._dotted_identifier_name,
    $._property_identifier,
    $._async_instance_modifiers,
    $._declaration_modifier_word,
    $._type_only_modifier,
    $._type_member_modifier_word,
    $._type_operator_word,
    $._callable,
    $._type_parameter_modifier_prefix,
    $._expr,
    $._primary_expression,
    $._literal_expression,
    $._numeric_literal,
    $._decimal_integer,
    $._argument,
    $._open_bracket,
    $._identifier_name,
    $._open_type,
    $._open_list_type,
    $._non_conditional_type,
    $._union,
    $._intersection,
    $._prefix_type,
    $._attached_type_argument_field,
    $._plain_declaration,
    $._parameter,
    $._switched_parameter,
    $._undecorated_parameter,
    $._binding,
  ],
  extras: ($) => [$._whitespace, $.comment, $._end_line_break, $._no_end],
  conflicts: ($) => [
    [$.rx_ordinary_nonempty_class_ranges_no_dash],
    [$.rx_u_nonempty_class_ranges_no_dash],
    [$.assignment_expression, $._assignment_target],
    [$._update, $.assignment_expression],
    [$._update, $.no_in_assignment_expression],
    [$._open_assignment_array_pattern, $._open_array],
    [$._member, $._simple_target],
    [$._call, $._simple_target],
    [$._new, $._simple_target],
    [$._prefix_expression, $._asserted_target],
    [$._power_base, $._asserted_target],
    [$._asserted_operand, $._asserted_target],
    [$._binary, $._asserted_target],
    [$._call, $._access_target],
    [$._member, $._access_target],
    [
      $._new,
      $.instantiation_expression,
      $.new_expression,
      $.new_without_arguments,
      $.tagged_template,
    ],
    [$._new, $.instantiation_expression, $.call_expression, $.tagged_template],
    [$.super_tag, $.new_expression, $.new_without_arguments],
    [$._left_hand_side, $.call_instantiation, $.call_expression, $.call_tag],
    [$._left_hand_side, $.call_instantiation, $.import_call, $.call_tag],
    [$._type_keyword_name, $._identifier_word],
    [$._reference_name, $._identifier_word],
    [$._contextual_type_name, $._identifier_word],
    [$._identifier_word, $.import_specifier],
    [$._identifier_word, $.export_specifier],
    [$._identifier_word, $._for_of_iteration],
    [$._identifier_word, $._async_arrow_head],
    [$._group_open, $._arrow_parameters_ordinary],
    [$._assignment_property, $._open_object],
    [$._identifier, $._value_identifier],
    [$._open_assignment_object_pattern, $._open_object],
    [$._type_operator_keyword, $._readonly_modifier],
    [$._reference_name, $._value_identifier],
    [$._type_keyword_name, $.predefined_type],
    [$._type_keyword_name, $._type_operator_keyword],
    [$._reference_name, $._type_parameter_body],
  ],
  externals: ($) => [
    $._source_start,
    $._hashbang_start,
    $._unicode_identifier,
    $._escaped_identifier_start,
    $._escaped_contextual_name_start,
    $._escaped_type_start,
    $._escaped_as_start,
    $._escaped_const_start,
    $._escaped_this_start,
    $._escaped_target_start,
    $._escaped_meta_start,
    $._global_start,
    $._constructor_start,
    $._escaped_reserved_identifier_start,
    $._simple_escape,
    $._conditional_start,
    $._rx_source_character,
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
    $._line_break,
    $._restricted_operand,
    $._end_line_break,
    $._expression_start,
    $._async_declaration_start,
    $._declaration_modifier_start,
    $._decorated_modifier_start,
    $._ambient_modifier_start,
    $._exported_ambient_start,
    $._ambient_end,
    $._default_decorators_start,
    $._standalone_declare_start,
    $._using_declaration_start,
    ...functionTokens($),
    // Stop lookahead at this boundary.
    $._state_boundary,
    $._arrow_parameter_open,
    $._arrow_parameters_start,
    $._generic_parameter_open,
    $._generic_parameters_start,
    $._contextual_name_start,
    $._heritage_name_start,
    $._heritage_expression_start,
    $._heritage_end,
    $._infer_end,
    $._infer_extends,
    $._implements_class_name,
    $._declared_index_bracket,
    $._type_argument_start,
    $._type_list_start,
    $._tuple_label_start,
    $._operator_new_name,
    $._type_query_identifier,
    $._query_name_start,
    $._instantiation_end,
    $._committed_type_angle,
    $._committed_double_angle,
    $._function_type_start,
    $._type_parameter_modifier_start,
    $._binding_modifier_start,
    $._required_type_name,
    $._constraint_type_name,
    $._constraint_expression_start,
    $._reserved_type_identifier,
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
    $._async_function_modifier,
    $._modifier_start,
    $._parameter_modifier_start,
    $._module_await_start,
    $._declaration_end,
    $._import_expression_start,
    $._decorated_import_expression_start,
    $._type_end,
    $._no_end,
    $._label_colon,
    $._import_modifier_start,
    $._export_with,
    $._module_expression_start,
    $._phase_expression_start,
    $._import_before_angle,
    $._readonly_start,
    $._accessor_end,
    $._type_member_modifier_start,
    $._static_modifier_start,
    $._initialized_accessor_name_start,
    $._construct_new,
    $._return_type_start,
    $._predicate_start,
    $._asserts_start,
    $._do_semicolon,
    $.private_identifier,
    $._escaped_private_start,
    $.identifier_text,
    $._identifier_escape_start,
    $._identifier_end,
    $._default_expression_start,
    $._default_declaration_start,
    $._word_boundary,
    $._decimal_integer_end,
    $._radix_integer_end,
    "`",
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
    $._divide_assign,
    $._error_sentinel,
    $._never,
    ...regexpExternals($),
    "(",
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
      seq(choice($._source_start, $.hashbang_comment), repeat($._statement)),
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
    _open_bracket: ($) => choice("[", alias($._same_line_bracket, "[")),
    ...types,
    _identifier: ($) => choice($.identifier, $._identifier_word),
    _value_identifier: ($) =>
      choice(
        reserved("contextual_identifier", $.identifier),
        $._identifier_word,
      ),
    _identifier_word: ($) =>
      choice(
        ...[...contextualNames, ...qualifiedTypeKeywords].map((key) =>
          alias(key, $.identifier),
        ),
        alias($._type_operator_word, $.identifier),
        alias($._unicode_identifier, $.identifier),
        alias($.escaped_identifier, $.identifier),
        alias($._async_modifier, $.identifier),
        alias($._contextual_identifier, $.identifier),
      ),
    _identifier_name: ($) => identifierName($),
    _dotted_identifier_name: ($) => identifierName($, true),
    _semicolon: ($) => choice(";", $._asi),
    _private_name: ($) =>
      choice(
        $.private_identifier,
        alias($.escaped_private, $.private_identifier),
      ),
    ...Object.assign(
      {},
      ...[
        "identifier",
        "reserved_identifier",
        "contextual_name",
        "type",
        "as",
        "const",
        "this",
        "target",
        "meta",
        "private",
      ].map((name) => ({
        [`_open_escaped_${name}`]: ($) =>
          seq($[`_escaped_${name}_start`], repeat1($._identifier_part)),
        [`escaped_${name}`]: ($) =>
          seq($[`_open_escaped_${name}`], $._identifier_end),
      })),
    ),
    _identifier_part: ($) =>
      field(
        "part",
        choice(
          $.identifier_text,
          alias($.identifier_escape, $.escape_sequence),
        ),
      ),
    identifier_escape: ($) =>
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
    ...modules,
    ...lexical,
    ...regexpRules,
  },
});
