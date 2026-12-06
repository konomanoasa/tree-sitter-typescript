import { identifierContinue, identifierStart } from "./unicode/identifiers.js";
import data from "./unicode/properties.json" with { type: "json" };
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
  "type",
  "as",
  "from",
  "defer",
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

// Match instantiation precedence so outer type arguments beat a comparison.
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

function separated(rule) {
  return seq(rule, repeat(seq(",", rule)));
}

function commaList(rule) {
  return seq(separated(rule), optional(","));
}

// The word lexer stops before an escape even when it continues the same IdentifierName.
function boundedWord($, token) {
  return seq(token, $._word_boundary);
}

const word = new RegExp(
  `${characterClass(identifierStart)}${characterClass(identifierContinue)}*`,
  "u",
);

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
      boundedWord(
        $,
        choice(
          $._radix_integer,
          seq($._decimal_integer, $.exponent_part),
          seq($._decimal_fraction, optional($.exponent_part)),
        ),
      ),
    ),
  bigint: ($) =>
    boundedWord(
      $,
      seq(choice($._decimal_integer, $._radix_integer), token.immediate("n")),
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
  escape_sequence: ($) =>
    seq(
      alias($._string_unicode_start, "\\u"),
      choice(
        field("value", $.hex4_digits),
        seq(
          token.immediate("{"),
          field("value", $.code_point),
          token.immediate("}"),
        ),
      ),
    ),
  boolean: () => choice("true", "false"),
  null: () => "null",
  string: ($) =>
    choice(quoted($, '"', $._double_string), quoted($, "'", $._single_string)),
};

const regexpExternals = ($) => [
  $._decimal_start,
  $._octal_zero,
  $._octal_nonzero,
  $._octal_zero_two,
  $._octal_four_two,
  $._octal_zero_three,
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
  return seq(field("start", start), "-", field("end", end));
}

function bracedQuantifier($) {
  return seq(
    alias($._quantifier_open, "{"),
    choice(
      field("count", $.decimal_digits),
      seq(
        field("minimum", $.decimal_digits),
        ",",
        optional(field("maximum", $.decimal_digits)),
      ),
    ),
    "}",
  );
}

function unicodeEscape($) {
  return choice(
    seq(
      alias($._unicode_pair_start, "u"),
      $.hex_lead_surrogate,
      alias($._unicode_pair_separator, "\\u"),
      $.hex_trail_surrogate,
    ),
    seq(alias($._unicode_lead_start, "u"), $.hex_lead_surrogate),
    seq(alias($._unicode_trail_start, "u"), $.hex_trail_surrogate),
    seq(alias($._unicode_non_surrogate_start, "u"), $.hex_non_surrogate),
    seq(alias($._unicode_code_point_start, "u"), "{", $.code_point, "}"),
  );
}

function lookaround($, operators) {
  return seq("(", "?", operators, optional(field("body", $.disjunction)), ")");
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
        alias(new RustRegex(String.raw`[^\\\]-]`), $.public_source_character),
        alias($._rx_nul, $.public_source_character),
        seq("\\", $.class_escape),
        ...(!unicode ? [alias($._class_literal_backslash, "\\")] : []),
      ),
    class_escape: ($) =>
      choice(
        "b",
        $.character_class_escape,
        $.character_escape,
        ...(unicode
          ? ["-"]
          : [seq(alias($._class_control_start, "c"), $.class_control_letter)]),
      ),
    ...(!unicode
      ? { class_control_letter: ($) => choice($.decimal_digit, "_") }
      : {}),
  };
}

function classSetRules() {
  return {
    class_set_expression: ($) =>
      choice($.class_union, $.class_intersection, $.class_subtraction),
    class_union: ($) => repeat1(choice($.class_set_range, $.class_set_operand)),
    class_intersection: ($) =>
      seq(
        $.class_set_operand,
        repeat1(seq(alias($._class_intersection, "&&"), $.class_set_operand)),
      ),
    class_subtraction: ($) =>
      seq(
        $.class_set_operand,
        repeat1(seq(alias($._class_subtraction, "--"), $.class_set_operand)),
      ),
    class_set_range: ($) =>
      classRange($.class_set_character, $.class_set_character),
    class_set_operand: ($) =>
      choice($.nested_class, $.class_string_disjunction, $.class_set_character),
    nested_class: ($) =>
      choice(
        seq(
          "[",
          optional(alias($._class_negation, "^")),
          optional($.class_set_expression),
          "]",
        ),
        seq("\\", $.character_class_escape),
      ),
    class_string_disjunction: ($) =>
      seq("\\q", "{", optional($.class_string_disjunction_contents), "}"),
    class_string_disjunction_contents: ($) =>
      alternation($.non_empty_class_string),
    non_empty_class_string: ($) => repeat1($.class_set_character),
    class_set_character: ($) =>
      choice(
        alias($._class_set_raw_character, $.public_source_character),
        seq("\\", $.character_escape),
        seq("\\", $.class_set_reserved_punctuator),
        "\\b",
      ),
    class_set_reserved_punctuator: () => /[&\-!#%,:;<=>@`~]/,
  };
}

const regexpNumericRules = {
  quantifier: ($) => seq($.quantifier_prefix, optional("?")),
  quantifier_prefix: ($) => choice("*", "+", "?", bracedQuantifier($)),
  decimal_digits: ($) => repeat1($.decimal_digit),
  decimal_escape: ($) =>
    seq(
      alias($._decimal_start, $.public_non_zero_digit),
      optional($.decimal_digits),
    ),
  hex_escape_sequence: ($) =>
    seq(alias($._hex_start, "x"), $.hex_digit, $.hex_digit),
};

function regexpUnicodeEscapeRules(unicode) {
  return {
    decimal_digit: () => token(prec(1, /[0-9]/)),
    reg_exp_unicode_escape_sequence: ($) =>
      unicode
        ? unicodeEscape($)
        : seq(alias($._unicode_fixed_start, "u"), $.hex4_digits),
    hex_lead_surrogate: ($) => $.hex4_digits,
    hex_trail_surrogate: ($) => $.hex4_digits,
    hex_non_surrogate: ($) => $.hex4_digits,
    hex4_digits: ($) => seq($.hex_digit, $.hex_digit, $.hex_digit, $.hex_digit),
    code_point: ($) => $.hex_digits,
    hex_digits: ($) => repeat1($.hex_digit),
    hex_digit: () => /[0-9A-Fa-f]/,
    ...(unicode
      ? {
          unicode_property_value_expression: ($) =>
            choice(
              seq($.unicode_property_name, "=", $.unicode_property_value),
              $.lone_unicode_property_name_or_value,
            ),
          unicode_property_name: ($) => $.unicode_property_name_characters,
          unicode_property_name_characters: ($) =>
            repeat1($.unicode_property_name_character),
          unicode_property_name_character: ($) => choice($.ascii_letter, "_"),
          unicode_property_value: ($) => $.unicode_property_value_characters,
          lone_unicode_property_name_or_value: ($) =>
            $.unicode_property_value_characters,
          unicode_property_value_characters: ($) =>
            repeat1($.unicode_property_value_character),
          unicode_property_value_character: ($) =>
            choice($.unicode_property_name_character, $.decimal_digit),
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
  const identifierCharacters = (characters) =>
    new RustRegex(
      unicode ? characters : String.raw`[${characters}&&[\u{0}-\u{ffff}]]`,
    );
  const identifierChar = ($, character) =>
    choice(
      character,
      ...(!unicode ? [$.unicode_surrogate_pair] : []),
      seq(
        "\\",
        unicode
          ? $.reg_exp_unicode_escape_sequence
          : alias(
              $._identifier_unicode_escape_sequence,
              $.public_reg_exp_unicode_escape_sequence,
            ),
      ),
    );
  return {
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
        seq("\\", $.atom_escape),
        $.character_class,
        seq(
          "(",
          optional($.group_specifier),
          optional(field("body", $.disjunction)),
          ")",
        ),
        seq(
          "(",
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
          ")",
        ),
        ...(!unicode ? [alias($._literal_backslash, "\\")] : []),
      ),
    [patternCharacterName]: ($) =>
      choice(
        alias(
          new RustRegex(
            unicode
              ? String.raw`[^/\r\n\u2028\u2029$()*+.?\[\]^{|}\\]`
              : String.raw`[^/\r\n\u2028\u2029$()*+.?\[^{|\\]`,
          ),
          $.public_source_character,
        ),
        alias($._rx_nul, $.public_source_character),
        ...(!unicode
          ? [alias($._literal_open_brace, $.public_source_character)]
          : []),
      ),
    group_specifier: ($) => seq("?", $.group_name),
    group_name: ($) => seq("<", field("name", $.reg_exp_identifier_name), ">"),
    reg_exp_identifier_name: ($) =>
      seq($.reg_exp_identifier_start, repeat($.reg_exp_identifier_part)),
    reg_exp_identifier_start: ($) => identifierChar($, $.identifier_start_char),
    reg_exp_identifier_part: ($) => identifierChar($, $.identifier_part_char),
    identifier_start_char: ($) => choice($.unicode_id_start, "$", "_"),
    identifier_part_char: ($) => choice($.unicode_id_continue, "$"),
    unicode_id_start: () =>
      identifierCharacters(characterClass(data.properties.ID_Start)),
    unicode_id_continue: () =>
      identifierCharacters(characterClass(data.properties.ID_Continue)),
    ...(!unicode
      ? { unicode_surrogate_pair: () => /[\u{10000}-\u{10ffff}]/u }
      : {}),
    regular_expression_modifiers: ($) => repeat1($.regular_expression_modifier),
    regular_expression_modifier: () => /[ims]/,
    ...regexpNumericRules,
    ...(unicode ? unicodeRegexpEscapes : ordinaryRegexpEscapes),
    atom_escape: ($) =>
      choice(
        $.decimal_escape,
        $.character_class_escape,
        $.character_escape,
        seq(alias($._named_reference_start, "k"), $.group_name),
      ),
    character_escape: ($) =>
      choice(
        $.control_escape,
        seq(alias($._control_start, "c"), $.ascii_letter),
        alias($._null_zero, "0"),
        $.hex_escape_sequence,
        $.reg_exp_unicode_escape_sequence,
        $.identity_escape,
        ...(!unicode ? [$.legacy_octal_escape_sequence] : []),
      ),
    control_escape: () => /[fnrtv]/,
    ascii_letter: () => /[A-Za-z]/,
    ...(!unicode ? { _identifier_unicode_escape_sequence: unicodeEscape } : {}),
    identity_escape: ($) =>
      unicode
        ? choice($.syntax_character, "/")
        : $.source_character_identity_escape,
    ...(unicode
      ? { syntax_character: () => token(choice(..."^$\\.*+?()[]{}|")) }
      : {}),
    ...(!unicode
      ? {
          source_character_identity_escape: ($) =>
            alias($._identity_source, $.public_source_character),
          legacy_octal_escape_sequence: ($) =>
            choice(
              alias($._octal_zero, "0"),
              $.non_zero_octal_digit,
              seq(
                alias($._octal_zero_two, $.public_zero_to_three),
                $.octal_digit,
              ),
              seq(
                alias($._octal_four_two, $.public_four_to_seven),
                $.octal_digit,
              ),
              seq(
                alias($._octal_zero_three, $.public_zero_to_three),
                $.octal_digit,
                $.octal_digit,
              ),
            ),
          non_zero_octal_digit: ($) =>
            alias($._octal_nonzero, $.public_octal_digit),
          octal_digit: () => /[0-7]/,
        }
      : {}),
    character_class_escape: ($) =>
      unicode
        ? choice(
            /[dDsSwW]/,
            seq(
              choice("p", "P"),
              "{",
              $.unicode_property_value_expression,
              "}",
            ),
          )
        : /[dDsSwW]/,
    character_class: ($) =>
      seq(
        "[",
        optional(sets ? alias($._class_negation, "^") : "^"),
        optional(sets ? $.class_set_expression : $.nonempty_class_ranges),
        "]",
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
    [$._rx_u_unicode_property_name, $._rx_u_unicode_property_value_character],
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
            alias($[localName(mode, "disjunction")], $.regex_pattern),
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
const arrows = ["async", "ordinary"];

function functionTokens($) {
  return [
    ...modes.flatMap((outer) =>
      modes.map((mode) => $[`_open_${outer}_to_${mode}`]),
    ),
    ...modes.map((outer) => $[`_restore_${outer}`]),
    ...modes.flatMap((outer) =>
      arrows.map((mode) => $[`_begin_${outer}_to_${mode}`]),
    ),
    $._end_concise,
    $._contextual_identifier,
  ];
}

const functionBodies = {
  _block_tail: ($) => seq(repeat($._statement), "}"),
  _concise_expression: ($) => seq(field("body", $._expr), $._end_concise),
};
for (const mode of modes) {
  functionBodies[`_block_${mode}`] = ($) =>
    choice(
      ...modes.map((outer) =>
        seq(
          alias($[`_open_${outer}_to_${mode}`], "{"),
          $._block_tail,
          $[`_restore_${outer}`],
        ),
      ),
    );
}
for (const mode of arrows) {
  functionBodies[`_concise_${mode}`] = ($) =>
    choice(
      ...modes.map((outer) =>
        seq(
          $[`_begin_${outer}_to_${mode}`],
          $._concise_expression,
          $[`_restore_${outer}`],
        ),
      ),
    );
}

function block($, mode) {
  return field("body", alias($[`_block_${mode}`], $.statement_block));
}

const binaryOperators = [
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
  if (name === "<") return $._open_angle;
  if (name === "<<") return alias($._left_shift, "<<");
  if (name === "+") return alias($._plus, "+");
  if (name === "-") return alias($._minus, "-");
  return name;
}

function access($, object, optionalChain) {
  return seq(
    field("object", object),
    optionalChain
      ? seq(
          alias($._optional_chain_operator, "?."),
          choice($._property_identifier, $._computed_access),
        )
      : choice(seq(".", $._property_identifier), $._computed_access),
  );
}

function tag($, base) {
  return seq(
    field("tag", base),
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
      .map((name) => operator($, name));
    return prec.left(
      index + 6,
      infix($._binary, ops.length === 1 ? ops[0] : choice(...ops), $._binary),
    );
  });
  if (allowIn)
    levels.push(prec.left(10, infix($.private_identifier, "in", $._binary)));
  return choice(...levels);
}

function conditional($, consequence) {
  return prec.right(
    2,
    seq(
      field("condition", $._short_circuit),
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
  _primary_expression: ($) =>
    choice(
      $._identifier,
      $._numeric_literal,
      $.string,
      $.boolean,
      $.null,
      $.this,
      $.regex_literal,
      $.template_string,
      $.array,
      $.object,
      $.parenthesized_expression,
      $.function_expression,
      $.class_expression,
    ),
  _expr: ($) =>
    choice(
      $._short_circuit,
      $.conditional_expression,
      $.assignment_expression,
      $.arrow_function,
      $.yield_expression,
    ),
  _short_circuit: ($, nodes = $) =>
    choice($._logical_operand, alias($._coalesce, nodes.binary_expression)),
  _logical_operand: ($, nodes = $) =>
    choice($._binary, alias($._logical, nodes.binary_expression)),
  _logical: ($) =>
    choice(
      prec.left(4, infix($._logical_operand, "||", $._logical_operand)),
      prec.left(5, infix($._logical_operand, "&&", $._logical_operand)),
    ),
  _coalesce: ($, nodes = $) =>
    infix(
      choice($._binary, alias($._coalesce, nodes.binary_expression)),
      "??",
      $._binary,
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
  _left_hand_side: ($) => choice($._new, $._call, $._optional_chain),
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
      $.import_call,
      alias($._call_member, nodes.member_expression),
      alias($._call_tag, nodes.tagged_template),
      alias($._call_non_null, nodes.non_null_expression),
      alias($._call_instantiation, nodes.instantiation_expression),
    ),
  // A non-null assertion permits a tag, but a following access or call continues the optional chain.
  _optional_chain: ($, nodes = $) =>
    choice(
      alias($._optional_member, nodes.member_expression),
      alias($._optional_call, nodes.call_expression),
      alias($._chain_member, nodes.member_expression),
      alias($._chain_call, nodes.call_expression),
      alias($._chain_non_null, nodes.non_null_expression),
    ),
  _callable: ($) => choice($._member, $._call, $._optional_chain),
  _access_target: ($, nodes = $) =>
    choice(
      $.member_expression,
      alias($._super_access, nodes.member_expression),
      alias($._call_member, nodes.member_expression),
    ),
  type_assertion: ($) =>
    prec.right(
      16,
      seq(
        $._single_open_angle,
        field("type", choice($._type, "const")),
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
        field("type", choice($._type, "const")),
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
    instantiate($, choice($._call, $._optional_chain)),
  this: () => "this",
  super: () => "super",
  _super_access: ($) =>
    seq(
      field("object", $.super),
      choice(
        seq(".", field("property", $._identifier_name)),
        $._computed_access,
      ),
    ),
  _super_call: ($) =>
    seq(field("function", $.super), field("arguments", $.arguments)),
  _left_shift: ($) => prec.dynamic(1, seq($._double_angle, $._angle)),
  _left_shift_assign: ($) => seq($._double_angle, token.immediate(/<=/)),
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
  update_expression: ($) =>
    choice(
      prec.right(
        17,
        seq(field("operator", choice("++", "--")), field("argument", $._unary)),
      ),
      prec.left(
        18,
        seq(
          field("argument", $._left_hand_side),
          field(
            "operator",
            choice(
              alias($._postfix_increment, "++"),
              alias($._postfix_decrement, "--"),
            ),
          ),
        ),
      ),
    ),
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
      prec.dynamic(
        1,
        infix(
          choice($.assignment_array_pattern, $.assignment_object_pattern),
          "=",
          $._expr,
        ),
      ),
    ),
  _simple_target: ($, nodes = $) =>
    choice(
      $._identifier,
      $._numeric_literal,
      $.string,
      $.boolean,
      $.null,
      $.this,
      $.regex_literal,
      $.template_string,
      $.parenthesized_expression,
      $.function_expression,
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
      $.import_call,
      $._access_target,
      $.non_null_expression,
      alias($._call_non_null, nodes.non_null_expression),
      $._optional_chain,
    ),
  _assignment_target: ($) =>
    choice(
      $._simple_target,
      $.assignment_array_pattern,
      $.assignment_object_pattern,
    ),
  _asserted_target: ($) =>
    choice($.as_expression, $.satisfies_expression, $.type_assertion),
  _assignment_element: ($) =>
    choice($._assignment_target, $._asserted_target, $.assignment_default),
  // Prefer a nested pattern default over a literal's assignment expression.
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
  _assignment_property: ($) =>
    choice(
      $._identifier,
      alias($._assignment_shorthand_default, $.assignment_default),
      $.assignment_pair,
    ),
  _assignment_shorthand_default: ($) =>
    seq(field("left", $._identifier), "=", field("right", $._expr)),
  assignment_pair: ($) =>
    seq(
      field("name", $._property_name),
      ":",
      field("value", $._assignment_element),
    ),
  _assignment_rest_property: ($) =>
    seq("...", field("argument", choice($._simple_target, $._asserted_target))),
  conditional_expression: ($) => conditional($, $._expr),
  parenthesized_expression: ($) => seq("(", $._expression, ")"),
  _property_identifier: ($) =>
    field("property", choice($._identifier_name, $.private_identifier)),
  _computed_access: ($) => seq($._open_computed_access, "]"),
  _open_computed_access: ($) =>
    seq($._open_bracket, field("property", $._expression)),
  member_expression: ($) => access($, $._member, false),
  _call_member: ($) => access($, $._call, false),
  _optional_member: ($) => access($, $._callable, true),
  _chain_member: ($) => access($, $._optional_chain, false),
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
  _open_arguments: ($) => seq("(", optional(commaList($._argument))),
  _argument: ($) => choice($._expr, $.spread_element),
  spread_element: ($) => seq("...", field("argument", $._expr)),
  new_expression: ($) =>
    seq("new", field("constructor", $._member), $._call_arguments),
  _new_without_arguments: ($) =>
    prec.right(
      choice(
        seq("new", field("constructor", $._new)),
        prec.dynamic(
          2,
          seq(
            "new",
            field("constructor", $._member),
            field(
              "type_arguments",
              alias($._instantiation_type_arguments, $.type_arguments),
            ),
          ),
        ),
      ),
    ),
  meta_property: () =>
    choice(seq("new", ".", "target"), seq("import", ".", "meta")),
  import_call: ($) =>
    seq(
      "import",
      optional(seq(".", field("phase", "defer"))),
      "(",
      field("source", $._expr),
      optional(
        seq(",", optional(seq(field("options", $._expr), optional(",")))),
      ),
      ")",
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
            $._identifier,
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
  computed_property_name: ($) => seq($._open_bracket, $._expr, "]"),
  tagged_template: ($) => tag($, $._member),
  _call_tag: ($, nodes = $) =>
    tag(
      $,
      choice($._call, alias($._chain_non_null, nodes.non_null_expression)),
    ),
  _tagged_template: ($) => template($, true),
  template_string: ($) => template($, false),
  template_substitution: ($) =>
    seq("${", field("expression", $._expression), "}"),
};

function template($, tagged) {
  return seq(
    "`",
    repeat(
      choice(
        alias($._template_chars, $.template_content),
        $._escape,
        ...(tagged
          ? [alias($._invalid_template_escape, $.invalid_escape_sequence)]
          : []),
        $.template_substitution,
      ),
    ),
    "`",
  );
}

function noInName(name) {
  return `_no_in_${name.replace(/^_/, "")}`;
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
    ["_optional_chain", "_call_tag"],
    ["_new", "instantiation_expression", "call_expression", "tagged_template"],
  ];
  return groups.flatMap((names) => [
    names.map((name) => $[name]),
    names.map((name) => $[noInName(name)]),
  ]);
}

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
    "_simple_target",
    "_access_target",
    "conditional_expression",
    "arrow_function",
    "_concise_async",
    "_concise_ordinary",
    "_concise_expression",
    "yield_expression",
    "_short_circuit",
    "_logical_operand",
    "_logical",
    "_coalesce",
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
    "_left_hand_side",
    "_new",
    "_new_without_arguments",
    "new_expression",
    "_member",
    "_callable",
    "_call",
    "_call_member",
    "_optional_chain",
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
    "_primary_expression",
    "array",
    "_open_array",
    "_argument",
    "spread_element",
    "_lexical_declarators",
    "_var_declarators",
    "variable_declarator",
    "_using_declarator",
    "_initializer",
  ]);
  const variants = {};
  for (const name of names) {
    variants[noInName(name)] = ($) => {
      const context = new Proxy($, {
        get(target, key) {
          if (typeof key !== "string" || !names.has(key)) return target[key];
          const symbol = target[noInName(key)];
          return key.startsWith("_") ? symbol : alias(symbol, target[key]);
        },
      });
      if (name === "binary_expression") return binaryExpression(context, false);
      if (name === "conditional_expression")
        return conditional(context, $._expr);
      return rules[name](context, $);
    };
  }
  return variants;
}

function func($, name, declaration = false) {
  return choice(
    ...["ordinary", "async", "generator", "async_generator"].map((mode) =>
      seq(
        ...(mode.includes("async")
          ? [
              ...(declaration ? [$._async_declaration_start] : []),
              alias($._async_modifier, "async"),
            ]
          : []),
        "function",
        ...(mode.includes("generator") ? ["*"] : []),
        name,
        $._signature,
        declaration ? choice(block($, mode), $._semicolon) : block($, mode),
      ),
    ),
  );
}

function parameterList($) {
  return seq(
    "(",
    optional(
      commaList(
        choice(
          $._binding_element,
          $.rest_pattern,
          $.typed_parameter,
          $.parameter_property,
          $.decorated_parameter,
        ),
      ),
    ),
    ")",
  );
}

function optionalOperand($, keyword, name, operand) {
  return seq(
    keyword,
    optional(seq($._restricted_operand, field(name, operand))),
    $._semicolon,
  );
}

const statements = {
  _statement: ($) =>
    choice(
      $._declaration,
      $.variable_statement,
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
  _declaration: ($) =>
    choice($._named_declaration, $.ambient_declaration, $.global_declaration),
  _named_declaration: ($) =>
    choice(
      $.lexical_declaration,
      $.function_declaration,
      $.class_declaration,
      $.type_alias_declaration,
      $.interface_declaration,
      $.enum_declaration,
      $.namespace_declaration,
    ),
  _heritage_type: ($) =>
    choice(
      $._qualified_name,
      $.generic_type,
      $._type_keyword_name,
      alias($._keyword_generic_type, $.generic_type),
    ),
  ambient_declaration: ($) =>
    seq(
      "declare",
      field(
        "declaration",
        choice(
          $._named_declaration,
          $.variable_statement,
          $.global_declaration,
        ),
      ),
    ),
  global_declaration: ($) => seq("global", field("body", $.namespace_body)),
  namespace_declaration: ($) =>
    seq(
      choice("namespace", "module"),
      field("name", choice($._namespace_name, $.string)),
      choice(field("body", $.namespace_body), $._semicolon),
    ),
  namespace_body: ($) => seq("{", repeat($._module_item), "}"),
  interface_declaration: ($) =>
    seq("interface", field("name", $._type_name), $._interface_tail),
  _interface_tail: ($) =>
    seq(
      optional(field("type_parameters", $.type_parameters)),
      optional(
        seq($._extends_keyword, separated(field("extends", $._heritage_type))),
      ),
      field("body", $.object_type),
    ),
  _default_class: ($) =>
    seq(
      repeat($.decorator),
      optional("abstract"),
      "class",
      optional(field("name", $._identifier)),
      $._class_tail,
    ),
  enum_declaration: ($) =>
    seq(
      optional("const"),
      "enum",
      field("name", $._identifier),
      "{",
      optional(commaList($.enum_member)),
      "}",
    ),
  enum_member: ($) =>
    seq(field("name", $._property_name), optional($._initializer)),
  decorator: ($) =>
    seq(
      "@",
      field(
        "expression",
        choice(
          $._identifier,
          $._access_target,
          alias($._optional_member, $.member_expression),
          alias($._chain_member, $.member_expression),
          $.call_expression,
          alias($._optional_call, $.call_expression),
          alias($._chain_call, $.call_expression),
          $.parenthesized_expression,
        ),
      ),
    ),
  decorated_parameter: ($) =>
    seq(
      repeat1($.decorator),
      choice(
        $.parameter_property,
        $._binding_element,
        alias($._typed_binding, $.typed_parameter),
        $.rest_pattern,
      ),
    ),
  parameter_property: ($) =>
    seq(
      repeat1(
        choice(
          $._readonly_modifier,
          seq(
            $._modifier_start,
            choice("public", "private", "protected", "override"),
          ),
        ),
      ),
      field("name", $._identifier),
      optional("?"),
      optional(field("type", $.type_annotation)),
      optional($._initializer),
    ),
  statement_block: ($) => prec(1, seq("{", repeat($._statement), "}")),
  empty_statement: () => ";",
  expression_statement: ($) =>
    seq($._expression_start, field("expression", $._expression), $._semicolon),
  labelled_statement: ($) =>
    seq(
      $._expression_start,
      field("label", $._identifier),
      ":",
      field("body", $._statement),
    ),
  variable_statement: ($) => seq($._var_declarators, $._semicolon),
  _var_declarators: ($) => seq("var", separated($.variable_declarator)),
  lexical_declaration: ($) => seq($._lexical_declarators, $._semicolon),
  _lexical_declarators: ($, nodes = $) =>
    choice(
      seq(
        field("kind", choice("let", "const")),
        separated($.variable_declarator),
      ),
      seq(
        $._using_declaration_start,
        field("kind", choice("using", seq("await", "using"))),
        separated(alias($._using_declarator, nodes.variable_declarator)),
      ),
    ),
  variable_declarator: ($) => declarator($, $._binding),
  _using_declarator: ($) => declarator($, $._identifier),
  _initializer: ($) => seq("=", field("value", $._expr)),
  _binding: ($) => choice($._identifier, $.array_pattern, $.object_pattern),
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
      optional(
        choice(
          $._binding_property,
          alias($._binding_rest_property, $.rest_pattern),
        ),
      ),
      "}",
    ),
  _binding_property: ($) =>
    choice(
      $._binding_identifier,
      alias($._binding_shorthand_default, $.assignment_pattern),
      $.pair_pattern,
    ),
  // A binding names `await` and `yield` where a property name, an export name
  // or an expression in the same state lexes them as keywords.
  _binding_identifier: ($) =>
    choice(
      $._identifier,
      ...["await", "yield"].map((word) => alias(word, $.identifier)),
    ),
  _binding_shorthand_default: ($) =>
    seq(field("left", $._binding_identifier), "=", field("right", $._expr)),
  _binding_rest_property: ($) => seq("...", field("argument", $._identifier)),
  pair_pattern: ($) =>
    seq(
      field("name", $._property_name),
      ":",
      field("value", $._binding_element),
    ),
  rest_pattern: ($) => seq("...", field("argument", $._binding)),
  function_declaration: ($) => func($, field("name", $._identifier), true),
  function_expression: ($) => func($, optional(field("name", $._identifier))),
  formal_parameters: parameterList,
  _arrow_parameters: ($) =>
    choice(field("parameters", $._identifier), $._signature),
  _async_arrow_head: ($) =>
    seq(
      alias($._async_modifier, "async"),
      choice(
        $._arrow_parameters,
        field("parameters", alias("of", $.identifier)),
      ),
    ),
  arrow_function: ($) =>
    prec.right(
      1,
      choice(
        ...["ordinary", "async"].map((mode) =>
          seq(
            mode === "async" ? $._async_arrow_head : $._arrow_parameters,
            alias($._arrow, "=>"),
            choice(block($, mode), $[`_concise_${mode}`]),
          ),
        ),
      ),
    ),
  class_declaration: ($) =>
    seq(
      repeat($.decorator),
      optional("abstract"),
      "class",
      field("name", $._identifier),
      $._class_tail,
    ),
  class_expression: ($) =>
    seq(
      repeat($.decorator),
      "class",
      optional(field("name", $._identifier)),
      $._class_tail,
    ),
  _class_tail: ($) =>
    seq(
      optional(field("type_parameters", $.type_parameters)),
      optional($._class_extends),
      optional($._class_implements),
      field("body", $.class_body),
    ),
  _class_extends: ($) =>
    seq(
      $._extends_keyword,
      field("heritage", $._left_hand_side),
      optional(field("type_arguments", $.type_arguments)),
    ),
  _class_implements: ($) =>
    seq("implements", separated(field("implements", $._heritage_type))),
  class_body: ($) =>
    seq(
      "{",
      repeat(
        choice(
          ";",
          $.class_field,
          $.method_definition,
          $.class_static_block,
          seq(alias($._class_index_signature, $.index_signature), $._semicolon),
        ),
      ),
      "}",
    ),
  class_static_block: ($) => seq("static", block($, "async")),
  class_field: ($) =>
    seq(
      repeat($.decorator),
      repeat($._class_modifier),
      field("name", choice($._property_name, $.private_identifier)),
      optional(choice("?", "!")),
      optional(field("type", $.type_annotation)),
      optional($._initializer),
      $._semicolon,
    ),
  _class_modifier: ($) =>
    choice(
      "static",
      $._readonly_modifier,
      seq(
        $._modifier_start,
        choice(
          "public",
          "protected",
          "private",
          "abstract",
          "declare",
          "override",
          "accessor",
        ),
      ),
    ),
  method_definition: ($) => method($, true),
  _object_method: ($) => method($, false),
  return_statement: ($) =>
    optionalOperand($, "return", "argument", $._expression),
  throw_statement: ($) =>
    seq(
      "throw",
      $._restricted_operand,
      field("argument", $._expression),
      $._semicolon,
    ),
  break_statement: ($) => optionalOperand($, "break", "label", $._identifier),
  continue_statement: ($) =>
    optionalOperand($, "continue", "label", $._identifier),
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
  for_statement: ($) =>
    seq(
      "for",
      "(",
      $._for_start,
      choice(
        alias($._for_lexical_declaration, $.lexical_declaration),
        alias($._for_variable_statement, $.variable_statement),
        seq(optional(field("initializer", $._no_in_expression)), ";"),
      ),
      optional(field("condition", $._expression)),
      ";",
      optional(field("increment", $._expression)),
      ")",
      field("body", $._statement),
    ),
  _for_start: ($) => choice($._for_of_start, $._for_async_of_start),
  _for_lexical_declaration: ($) => seq($._no_in_lexical_declarators, ";"),
  _for_variable_statement: ($) => seq($._no_in_var_declarators, ";"),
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
    seq("case", field("value", $._expression), ":", repeat($._statement)),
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

function declarator($, name) {
  return seq(
    field("name", name),
    optional("!"),
    optional(field("type", $.type_annotation)),
    optional($._initializer),
  );
}

function iteration($, operator) {
  return seq(
    "for",
    ...(operator === "of"
      ? [choice(seq("(", $._for_of_start), seq("await", "("))]
      : ["(", $._for_start]),
    choice(
      seq(
        field(
          "left",
          choice(
            seq(choice("let", "const", "var"), $._binding),
            ...(operator === "of"
              ? [
                  seq(
                    $._using_declaration_start,
                    choice("using", seq("await", "using")),
                    $._identifier,
                  ),
                ]
              : []),
          ),
        ),
        optional(field("type", $.type_annotation)),
      ),
      field(
        "left",
        choice($._no_in_assignment_target, $._no_in_asserted_target),
      ),
    ),
    operator,
    field("right", operator === "in" ? $._expression : $._expr),
    ")",
    field("body", $._statement),
  );
}

function method($, inClass) {
  const name = field(
    "name",
    inClass ? choice($._property_name, $.private_identifier) : $._property_name,
  );
  return seq(
    ...(inClass ? [repeat($.decorator), repeat($._class_modifier)] : []),
    choice(
      ...["ordinary", "async", "generator", "async_generator"].map((mode) =>
        seq(
          ...(mode === "ordinary" ? [optional(choice("get", "set"))] : []),
          ...(mode.includes("async")
            ? [alias($._async_modifier, "async")]
            : []),
          ...(mode.includes("generator") ? ["*"] : []),
          name,
          ...(inClass ? [optional("?")] : []),
          $._signature,
          inClass ? choice(block($, mode), $._semicolon) : block($, mode),
        ),
      ),
    ),
  );
}

const types = {
  type_annotation: ($) => seq(":", $._type),
  _type_name: ($) =>
    choice(
      alias($.identifier, $.type_identifier),
      alias($._escaped_identifier, $.type_identifier),
      ...contextualNames.map((word) => alias(word, $.type_identifier)),
      alias($._async_modifier, $.type_identifier),
    ),
  _qualified_name: ($) =>
    choice($._type_name, $.nested_type_identifier, $.import_type),
  nested_type_identifier: ($) =>
    seq(
      field("module", choice($._qualified_name, $._type_keyword_name)),
      ".",
      field("name", $._type_property),
    ),
  _type_keyword_name: ($) =>
    choice(
      ...qualifiedTypeKeywords.map((word) => alias(word, $.type_identifier)),
    ),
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
    seq(field("module", $._entity_name), ".", field("name", $._type_name)),
  _namespace_name: ($) =>
    choice(
      $._type_name,
      alias($._nested_namespace_name, $.nested_type_identifier),
    ),
  _nested_namespace_name: ($) =>
    seq(
      field("module", $._namespace_name),
      ".",
      field("name", $._type_property),
    ),
  _type: ($) => choice($._non_conditional_type, $.conditional_type),
  _non_conditional_type: ($) =>
    choice($._union, $.function_type, $.constructor_type),
  _union: ($) => choice($._intersection, $.union_type),
  _intersection: ($) => choice($._prefix_type, $.intersection_type),
  _prefix_type: ($) => choice($._postfix_type, $.type_operator, $.infer_type),
  _postfix_type: ($) =>
    choice(
      $._qualified_name,
      $.generic_type,
      $.predefined_type,
      $.literal_type,
      $.this_type,
      $.parenthesized_type,
      $.array_type,
      $.indexed_access_type,
      $.tuple_type,
      $.object_type,
      $.mapped_type,
      $.type_query,
      $.template_literal_type,
    ),
  predefined_type: () => choice("void", ...qualifiedTypeKeywords),
  literal_type: ($) =>
    choice(
      $.string,
      $.boolean,
      $.null,
      $._numeric_literal,
      seq(alias($._minus, "-"), $._numeric_literal),
    ),
  this_type: () => "this",
  parenthesized_type: ($) => seq("(", $._type, ")"),
  array_type: ($) =>
    seq(
      field("element", $._postfix_type),
      alias($._same_line_bracket, "["),
      "]",
    ),
  indexed_access_type: ($) =>
    seq(field("object", $._postfix_type), $._type_index),
  _type_index: ($) =>
    seq(alias($._same_line_bracket, "["), field("index", $._type), "]"),
  union_type: ($) =>
    seq(
      optional(field("left", $._union)),
      "|",
      field("right", $._intersection),
    ),
  intersection_type: ($) =>
    seq(
      optional(field("left", $._intersection)),
      "&",
      field("right", $._prefix_type),
    ),
  conditional_type: ($) =>
    seq(
      field("check", $._union),
      alias($._conditional_extends, "extends"),
      field("extends", $._non_conditional_type),
      $._conditional_branches,
    ),
  _conditional_branches: ($) =>
    seq("?", field("consequence", $._type), ":", field("alternative", $._type)),
  // Parenthesized types share the readonly modifier marker with function parameters.
  type_operator: ($) =>
    seq(
      choice(
        field("operator", choice("keyof", "unique")),
        seq(optional($._readonly_start), field("operator", "readonly")),
      ),
      field("type", $._prefix_type),
    ),
  type_query: ($) =>
    prec.right(
      35,
      seq(
        "typeof",
        field("name", $._query_name),
        // Use the same precedence as generic types.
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
      $.this,
      $.import_type,
      alias($._query_member, $.member_expression),
    ),
  _query_member: ($) =>
    seq(
      field("object", $._query_name),
      ".",
      field("property", $._identifier_name),
    ),
  import_type: ($) =>
    seq(
      "import",
      "(",
      field("source", $.string),
      optional(seq(",", field("options", $.object))),
      ")",
    ),
  infer_type: ($) =>
    seq(
      "infer",
      field("name", $._type_name),
      optional(
        seq($._extends_keyword, field("constraint", $._non_conditional_type)),
      ),
    ),
  template_literal_type: ($) =>
    seq(
      "`",
      repeat(
        choice(
          alias($._template_chars, $.template_content),
          $._escape,
          $.template_type_substitution,
        ),
      ),
      "`",
    ),
  template_type_substitution: ($) => seq("${", field("type", $._type), "}"),
  tuple_type: ($) => seq($._open_tuple_type, "]"),
  _open_tuple_type: ($) =>
    seq(
      $._open_bracket,
      optional(
        commaList(
          choice($._type, $.optional_type, $.rest_type, $.named_tuple_member),
        ),
      ),
    ),
  optional_type: ($) => seq($._type, "?"),
  rest_type: ($) => seq("...", $._type),
  named_tuple_member: ($) =>
    seq(
      optional("..."),
      field("name", $._identifier),
      optional("?"),
      field("type", $.type_annotation),
    ),
  // Prefer reading the return type as a function over closing the arrow's annotation.
  function_type: ($) =>
    prec.right(
      prec.dynamic(
        1,
        seq(
          optional(field("type_parameters", $.type_parameters)),
          field("parameters", $.formal_parameters),
          "=>",
          field("return_type", $._return_type),
        ),
      ),
    ),
  constructor_type: ($) =>
    prec.right(
      seq(
        optional("abstract"),
        "new",
        optional(field("type_parameters", $.type_parameters)),
        field("parameters", $.formal_parameters),
        "=>",
        field("return_type", $._type),
      ),
    ),
  _return_type: ($) => choice($._type, $.type_predicate, $.asserts_predicate),
  type_predicate: ($) =>
    seq(
      field("parameter", choice($._identifier, $.this)),
      alias($._same_line_is, "is"),
      field("type", $._type),
    ),
  asserts_predicate: ($) =>
    seq(
      $._asserts_start,
      "asserts",
      field("parameter", choice($._identifier, $.this)),
      optional(seq("is", field("type", $._type))),
    ),
  _return_annotation: ($) =>
    choice(
      $.type_annotation,
      alias($._predicate_annotation, $.type_annotation),
    ),
  _predicate_annotation: ($) =>
    seq(":", choice($.type_predicate, $.asserts_predicate)),
  object_type: ($) => seq($._open_object_type, "}"),
  _open_object_type: ($) =>
    seq(
      "{",
      repeat(seq($._type_member, choice(",", ";", $._line_break_asi))),
      optional($._type_member),
    ),
  _type_member: ($) =>
    choice(
      $.property_signature,
      $.method_signature,
      $.call_signature,
      $.construct_signature,
      $.index_signature,
    ),
  property_signature: ($) =>
    seq(
      optional($._readonly_modifier),
      field("name", $._property_name),
      optional("?"),
      optional(field("type", $.type_annotation)),
    ),
  method_signature: ($) =>
    seq(
      optional(seq(choice("get", "set"), $._accessor_end)),
      field("name", $._property_name),
      optional("?"),
      $._signature,
    ),
  call_signature: ($) => $._signature,
  construct_signature: ($) => seq("new", $._signature),
  _signature: ($) =>
    seq(
      optional(field("type_parameters", $.type_parameters)),
      field("parameters", $.formal_parameters),
      optional(field("return_type", $._return_annotation)),
    ),
  _readonly_modifier: ($) => seq($._readonly_start, "readonly"),
  index_signature: ($) =>
    seq(optional($._readonly_modifier), $._index_signature_body),
  _class_index_signature: ($) =>
    seq(repeat($._class_modifier), $._index_signature_body),
  _index_signature_body: ($) =>
    seq(
      $._open_bracket,
      field("name", $._binding_identifier),
      field("index", $.type_annotation),
      "]",
      field("type", $.type_annotation),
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
      "in",
      field("source", $._type),
      optional(seq("as", field("alias", $._type))),
      "]",
    ),
  generic_type: ($) => genericType($, $._qualified_name),
  _keyword_generic_type: ($) => genericType($, $._type_keyword_name),
  _type_argument_list: ($) => commaList($._type),
  _attached_type_arguments: ($) =>
    seq(alias($._attached_angle, "<"), $._type_argument_list, ">"),
  _open_type_arguments: ($) => seq($._open_angle, $._type_argument_list),
  type_arguments: ($) => seq($._open_type_arguments, ">"),
  _instantiation_type_arguments: ($) =>
    seq($._open_type_arguments, $._instantiation_end, ">"),
  type_parameters: ($) =>
    seq($._single_open_angle, commaList($.type_parameter), ">"),
  type_parameter: ($) =>
    seq(
      repeat(seq($._modifier_start, choice("const", "in", "out"))),
      field("name", $._type_name),
      optional(seq($._extends_keyword, field("constraint", $._type))),
      optional(seq("=", field("default", $._type))),
    ),
  type_alias_declaration: ($) =>
    seq(
      "type",
      field("name", $._type_name),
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
    seq(field("name", $.this), optional(field("type", $.type_annotation))),
};

const modules = {
  import_declaration: ($) =>
    seq(
      "import",
      optional(
        seq(
          choice(
            seq(optional("type"), field("clause", $.import_clause)),
            seq(field("phase", "defer"), field("clause", $.namespace_import)),
          ),
          "from",
        ),
      ),
      field("source", $.string),
      optional(field("attributes", $.import_attributes)),
      $._semicolon,
    ),
  import_alias_declaration: ($) =>
    seq(
      "import",
      optional("type"),
      field("name", $._identifier),
      "=",
      field("value", choice($._entity_name, $.external_module_reference)),
      $._semicolon,
    ),
  external_module_reference: ($) =>
    seq("require", "(", field("source", $.string), ")"),
  import_clause: ($) =>
    choice(
      $._identifier,
      $.namespace_import,
      $.named_imports,
      seq($._identifier, ",", choice($.namespace_import, $.named_imports)),
    ),
  namespace_import: ($) => seq("*", "as", field("alias", $._identifier)),
  named_imports: ($) => seq("{", optional(commaList($.import_specifier)), "}"),
  import_specifier: ($) =>
    seq(
      optional("type"),
      choice(
        field("name", $._binding_identifier),
        seq(field("name", $._export_name), "as", field("alias", $._identifier)),
      ),
    ),
  _export_name: ($) => choice($._identifier_name, $.string),
  import_attributes: ($) =>
    seq("with", "{", optional(commaList($.import_attribute)), "}"),
  import_attribute: ($) =>
    seq(field("key", $._export_name), ":", field("value", $.string)),
  export_declaration: ($) =>
    seq(
      repeat($.decorator),
      "export",
      choice(
        field(
          "declaration",
          choice(
            $._declaration,
            $.variable_statement,
            $.import_alias_declaration,
          ),
        ),
        seq("=", field("value", $._expr), $._semicolon),
        seq("as", "namespace", field("name", $._identifier), $._semicolon),
        seq(
          "default",
          choice(
            seq(
              $._default_declaration_start,
              field(
                "declaration",
                choice(
                  alias($.function_expression, $.function_declaration),
                  alias($._default_class, $.class_declaration),
                  $.interface_declaration,
                ),
              ),
            ),
            seq(
              $._default_expression_start,
              field("value", $._expr),
              $._semicolon,
            ),
          ),
        ),
        seq(
          optional("type"),
          field("clause", $.named_exports),
          optional($._from_clause),
          $._semicolon,
        ),
        seq(
          optional("type"),
          field("clause", $.namespace_export),
          $._from_clause,
          $._semicolon,
        ),
      ),
    ),
  _from_clause: ($) =>
    seq(
      "from",
      field("source", $.string),
      optional(field("attributes", $.import_attributes)),
    ),
  namespace_export: ($) =>
    seq("*", optional(seq("as", field("alias", $._export_name)))),
  named_exports: ($) => seq("{", optional(commaList($.export_specifier)), "}"),
  export_specifier: ($) =>
    seq(
      optional("type"),
      field("name", $._export_name),
      optional(seq("as", field("alias", $._export_name))),
    ),
};

export default grammar({
  name: "typescript",
  word: ($) => $.identifier,
  reserved: { global: () => reservedWords },
  inline: ($) => [$._callable, $._no_in_callable, $._for_start],
  extras: ($) => [$._whitespace, $.comment, $._end_line_break],
  conflicts: ($) => [
    ...regexpConflicts($),
    ...expressionConflicts($),
    [$._open_tuple_type, $.array_pattern],
    [$._open_object_type, $.object_pattern],
    [$._binding_identifier, $._assignment_property, $._open_object],
    [$._assignment_property, $._open_object],
    [$.array_pattern, $.assignment_array_pattern, $._open_array],
    [$.object_pattern, $.assignment_object_pattern, $._open_object],
    [$.assignment_object_pattern, $._open_object],
    [$._angle, $._left_shift],
    [$._binding, $._primary_expression, $._simple_target],
    [$._binding_rest_property, $._primary_expression, $._simple_target],
    [$.array_pattern, $.assignment_array_pattern],
    [$._binding_identifier, $._assignment_shorthand_default],
    [$.object_pattern, $.assignment_object_pattern],
    [$._non_conditional_type, $.conditional_type],
    [$.union_type, $.intersection_type],
    [$._union, $.intersection_type],
    [$._non_conditional_type, $.union_type],
    [$._postfix_type, $.generic_type],
    [$.infer_type],
    [$.type_operator, $._readonly_modifier],
    [$.decorator, $._primary_expression],
    [$._this_parameter, $._primary_expression],
    [$.this_type, $.this],
    [$._binding, $._primary_expression],
    [$.decorator, $._call],
    [$.decorator, $._optional_chain],
    [$.predefined_type, $._identifier],
    [$._identifier, $._async_arrow_head],
    [$._identifier, $.export_specifier],
    [$._identifier, $.import_specifier],
    [$._identifier, $.import_declaration, $.import_alias_declaration],
    [$._identifier, $.function_expression],
    [$._identifier_name, $._binding_identifier],
    [$.construct_signature, $._identifier_name],
    [$._type_name, $._identifier],
    [$._qualified_name, $.type_parameter],
  ],
  externals: ($) => [
    $._source_start,
    $.hashbang_comment,
    $._escaped_identifier,
    $._escaped_reserved_identifier,
    $._simple_escape,
    $._optional_chain_operator,
    $._rx_nul,
    $._single_string,
    $._double_string,
    $._whitespace,
    $.comment,
    $._template_chars,
    $._invalid_template_escape,
    $._rx_open_ordinary,
    $._rx_open_u,
    $._rx_open_v,
    $._rx_close,
    $._rx_close_with_flags,
    $._asi,
    $._line_break_asi,
    $._restricted_operand,
    $._end_line_break,
    $._expression_start,
    $._async_declaration_start,
    $._using_declaration_start,
    $._for_of_start,
    $._for_async_of_start,
    ...functionTokens($),
    $._instantiation_end,
    $._non_null,
    $._conditional_extends,
    $._mapped_type_start,
    $._intrinsic,
    $._as_operator,
    $._satisfies_operator,
    $._same_line_is,
    $._same_line_less_than,
    $._same_line_double_angle,
    $._double_angle_start,
    $._same_line_bracket,
    $._postfix_increment,
    $._postfix_decrement,
    $._arrow,
    $._async_modifier,
    $._modifier_start,
    $._readonly_start,
    $._accessor_end,
    $._asserts_start,
    $._do_semicolon,
    $.private_identifier,
    $._default_expression_start,
    $._default_declaration_start,
    $._word_boundary,
    $._decimal_integer_end,
    $._numeric_separator,
    $._exponent_lower,
    $._exponent_upper,
    $._decimal_run,
    $._hex_run,
    $._octal_run,
    $._binary_run,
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
    $._less_than,
  ],
  rules: {
    source_file: ($) =>
      seq(choice($._source_start, $.hashbang_comment), repeat($._module_item)),
    _module_item: ($) =>
      choice(
        $._statement,
        $.import_declaration,
        $.export_declaration,
        $.import_alias_declaration,
      ),
    _extends_keyword: ($) =>
      choice("extends", alias($._conditional_extends, "extends")),
    _angle: ($) => choice($._single_angle, $._double_angle),
    _single_angle: ($) => choice($._less_than, $._same_line_less_than),
    _double_angle: ($) =>
      choice($._double_angle_start, $._same_line_double_angle),
    _attached_angle: ($) =>
      choice($._same_line_less_than, $._same_line_double_angle),
    _open_angle: ($) => alias($._angle, "<"),
    // tsc splits `<<` only before type arguments.
    _single_open_angle: ($) => alias($._single_angle, "<"),
    _open_bracket: ($) => choice("[", alias($._same_line_bracket, "[")),
    ...types,
    _identifier: ($) =>
      choice(
        $.identifier,
        ...[
          ...contextualNames,
          ...qualifiedTypeKeywords,
          "readonly",
          "keyof",
          "infer",
          "unique",
        ].map((key) => alias(key, $.identifier)),
        alias($._escaped_identifier, $.identifier),
        alias($._async_modifier, $.identifier),
        alias($._contextual_identifier, $.identifier),
      ),
    _identifier_name: ($) =>
      choice(
        $._identifier,
        ...[...reservedWords, "await", "yield"].map((word) =>
          alias(word, $.identifier),
        ),
        alias($._escaped_reserved_identifier, $.identifier),
      ),
    _semicolon: ($) => choice(";", $._asi),
    identifier: () => word,
    ...functionBodies,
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
