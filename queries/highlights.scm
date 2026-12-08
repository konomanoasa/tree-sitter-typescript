[
  (comment)
  (hashbang_comment)
] @comment

(identifier) @variable

(private_identifier) @variable.member

[
  "true"
  "false"
] @boolean

"null" @constant.builtin

[
  "this"
  (super)
] @variable.builtin

[
  "'"
  "\""
  "`"
] @punctuation.delimiter

[
  (string_content)
  (template_content)
] @string

[
  "("
  ")"
  "["
  "]"
  "{"
  "}"
] @punctuation.bracket

[
  ","
  ":"
  ";"
  "."
] @punctuation.delimiter

[
  "!"
  "!="
  "!=="
  "%"
  "%="
  "&"
  "&&"
  "&&="
  "&="
  "*"
  "**"
  "**="
  "*="
  "+"
  "++"
  "+="
  "-"
  "--"
  "-="
  "..."
  "/"
  "/="
  "<"
  "<<"
  "<<="
  "<="
  "="
  "=="
  "==="
  "=>"
  ">"
  ">="
  ">>"
  ">>="
  ">>>"
  ">>>="
  "?"
  "?."
  "??"
  "??="
  "^"
  "^="
  "|"
  "|="
  "||"
  "||="
  "~"
] @operator

[
  "const"
  "let"
  "var"
  "class"
  "extends"
  "debugger"
  "break"
  "continue"
] @keyword

[
  "if"
  "else"
  "switch"
  "case"
  "default"
] @keyword.conditional

[
  "for"
  "of"
  "while"
  "do"
] @keyword.repeat

"import" @keyword.import

[
  "async"
  "static"
  "get"
  "set"
] @keyword.modifier

"function" @keyword.function

[
  "return"
  "yield"
] @keyword.return

[
  "try"
  "catch"
  "finally"
  "throw"
] @keyword.exception

"await" @keyword.coroutine

[
  "in"
  "instanceof"
  "typeof"
  "delete"
  "void"
  "new"
] @keyword.operator

(for_in_statement
  "in" @keyword.repeat)

(for_of_statement
  "await" @keyword.repeat)

(meta_property
  "target" @variable.member)

(template_substitution
  [
    "${"
    "}"
  ] @punctuation.special)

[
  (escape_sequence
    !value)
  (invalid_escape_sequence)
  (hex4_digits)
  (code_point)
] @string.escape

(escape_sequence
  [
    "\\u"
    "{"
    "}"
  ] @string.escape)

[
  "0b"
  "0B"
  "0o"
  "0O"
  "0x"
  "0X"
  (binary_digits
    !group)
  (octal_digits
    !group)
  (decimal_digits
    !group)
  (hex_digits
    !group)
  (digit_group)
] @number

[
  (binary_digits
    "_" @number)
  (octal_digits
    "_" @number)
  (decimal_digits
    "_" @number)
  (hex_digits
    "_" @number)
  (number
    "." @number)
  (exponent_part
    [
      "e"
      "E"
      "+"
      "-"
    ] @number)
  (bigint
    "n" @number)
]

[
  (formal_parameters
    (identifier) @variable.parameter)
  (arrow_function
    parameters: (identifier) @variable.parameter)
  (formal_parameters
    (assignment_pattern
      left: (identifier) @variable.parameter))
  (formal_parameters
    (rest_pattern
      argument: (identifier) @variable.parameter))
  (_
    [
      "get"
      "set"
    ]
    parameter: (identifier) @variable.parameter)
  (_
    [
      "get"
      "set"
    ]
    parameter: (assignment_pattern
      left: (identifier) @variable.parameter))
  (_
    [
      "get"
      "set"
    ]
    parameter: (rest_pattern
      argument: (identifier) @variable.parameter))
]

[
  (labelled_statement
    label: (identifier) @label)
  (continue_statement
    label: (identifier) @label)
  (break_statement
    label: (identifier) @label)
]

[
  (function_declaration
    name: (identifier) @function)
  (function_expression
    name: (identifier) @function)
  (async_function_declaration
    name: (identifier) @function)
  (async_function_expression
    name: (identifier) @function)
  (generator_declaration
    name: (identifier) @function)
  (generator_expression
    name: (identifier) @function)
  (async_generator_declaration
    name: (identifier) @function)
  (async_generator_expression
    name: (identifier) @function)
]

[
  (class_declaration
    name: (identifier) @type.definition)
  (class_expression
    name: (identifier) @type.definition)
]

(new_expression
  constructor: (identifier) @type)

[
  (property
    name: [
      (identifier) @property
      (string
        (string_content) @property)
    ])
  (class_field
    name: [
      (identifier) @variable.member
      (string
        (string_content) @variable.member)
    ])
  (pair_pattern
    name: [
      (identifier) @property
      (string
        (string_content) @property)
    ])
  (assignment_pair
    name: [
      (identifier) @property
      (string
        (string_content) @property)
    ])
  (member_expression
    [
      "."
      "?."
    ]
    property: (identifier) @variable.member)
]

(method_definition
  name: [
    (identifier)
    (private_identifier)
  ] @function.method)

[
  (call_expression
    function: (identifier) @function.call)
  (tagged_template
    tag: (identifier) @function.call)
]

[
  (call_expression
    function: (member_expression
      [
        "."
        "?."
      ]
      property: [
        (identifier)
        (private_identifier)
      ] @function.method.call))
  (tagged_template
    tag: (member_expression
      [
        "."
        "?."
      ]
      property: [
        (identifier)
        (private_identifier)
      ] @function.method.call))
]

(member_expression
  "["
  property: (identifier) @variable
  "]")

(regex_literal
  "/" @punctuation.delimiter)

(regex_source_character) @string.regexp

[
  (regex_flags)
  (regex_regular_expression_modifier)
] @keyword.modifier

[
  (regex_atom
    "." @character.special)
  (regex_extended_atom
    "." @character.special)
]

(regex_group_name
  [
    "<"
    ">"
  ] @punctuation.bracket)

[
  "$"
  "\\b"
  "\\B"
  "<!"
] @operator

[
  (regex_atom
    "?" @punctuation.special)
  (regex_extended_atom
    "?" @punctuation.special)
  (regex_assertion
    "?" @punctuation.special)
  (regex_quantifiable_assertion
    "?" @punctuation.special)
  (regex_group_specifier
    "?" @punctuation.special)
]

(regex_quantifier_prefix
  (regex_decimal_digits
    (regex_decimal_digit) @number))

(regex_invalid_braced_quantifier
  (regex_decimal_digits
    (regex_decimal_digit) @number))

[
  (regex_unicode_id_start)
  (regex_unicode_id_continue)
  (regex_unicode_surrogate_pair)
] @label

(regex_identifier_start_char
  [
    "$"
    "_"
  ] @label)

(regex_identifier_part_char
  "$" @label)

(regex_reg_exp_unicode_escape_sequence
  "\\u" @string.escape)

[
  (regex_atom
    "\\" @string.escape
    (regex_atom_escape
      (regex_character_escape)))
  (regex_reg_exp_identifier_start
    "\\" @string.escape)
  (regex_reg_exp_identifier_part
    "\\" @string.escape)
]

[
  "0"
  "c"
  "u"
  "x"
  (regex_ascii_letter)
  (regex_control_escape)
  (regex_hex_digit)
  (regex_octal_digit)
  (regex_zero_to_three)
  (regex_four_to_seven)
  (regex_class_set_reserved_punctuator)
  (regex_syntax_character)
] @string.escape

(regex_identity_escape
  "/" @string.escape)

(regex_extended_atom
  "\\" @string.regexp)

(regex_extended_atom
  "\\" @string.escape
  (regex_atom_escape
    (regex_character_escape)))

(regex_class_atom_no_dash
  "\\" @string.regexp)

(regex_class_atom_no_dash
  "\\" @string.escape
  (regex_class_escape))

(regex_class_atom
  "-" @string.regexp)

(regex_class_escape
  [
    "b"
    "-"
  ] @string.escape)

(regex_class_control_letter
  [
    "_"
    (regex_decimal_digit)
  ] @string.escape)

(regex_source_character_identity_escape
  (regex_source_character) @string.escape)

(regex_non_zero_digit) @string.special.symbol

(regex_atom
  "\\" @string.special.symbol
  (regex_atom_escape
    (regex_decimal_escape)))

(regex_extended_atom
  "\\" @string.special.symbol
  (regex_atom_escape
    (regex_decimal_escape)))

(regex_decimal_escape
  (regex_decimal_digits
    (regex_decimal_digit) @string.special.symbol))

(regex_class_set_character
  [
    "\\"
    "\\b"
  ] @string.escape)

[
  "\\q"
  "k"
] @punctuation.special

[
  (regex_atom
    "\\" @punctuation.special
    (regex_atom_escape
      "k"))
  (regex_extended_atom
    "\\" @punctuation.special
    (regex_atom_escape
      "k"))
]

[
  (regex_atom
    "\\" @character.special
    (regex_atom_escape
      (regex_character_class_escape)))
  (regex_extended_atom
    "\\" @character.special
    (regex_atom_escape
      (regex_character_class_escape)))
  (regex_class_atom_no_dash
    "\\" @character.special
    (regex_class_escape
      (regex_character_class_escape)))
  (regex_nested_class
    "\\" @character.special)
]

((regex_character_class_escape) @character.special
  (#any-of? @character.special "d" "D" "s" "S" "w" "W"))

(regex_character_class_escape
  [
    "p"
    "P"
  ] @character.special)

(regex_unicode_property_name_character
  [
    (regex_ascii_letter)
    "_"
  ] @character.special)

(regex_unicode_property_value_character
  (regex_decimal_digit) @character.special)

[
  "export"
  "as"
  "from"
  "with"
] @keyword.import

(export_declaration
  "default" @keyword.import)

[
  (namespace_import
    alias: (identifier) @module)
  (namespace_export
    alias: (identifier) @module)
  (namespace_export
    alias: (string
      (string_content) @module))
]

(import_attribute
  key: [
    (identifier) @property
    (string
      (string_content) @property)
  ])

(meta_property
  "meta" @variable.member)

(type_identifier) @type

(predefined_type
  _ @type.builtin)

((predefined_type) @type.builtin
  (#eq? @type.builtin "intrinsic"))

((predefined_type) @type.builtin
  (#match? @type.builtin "\\\\"))

[
  (interface_declaration
    name: (type_identifier) @type.definition)
  (type_alias_declaration
    name: (type_identifier) @type.definition)
  (type_parameter
    name: (type_identifier) @type.definition)
  (enum_declaration
    name: (identifier) @type.definition)
]

[
  (typed_parameter
    name: (identifier) @variable.parameter)
  (parameter_property
    name: (identifier) @variable.parameter)
]

[
  (property_signature
    name: (identifier) @property)
  (enum_member
    name: (identifier) @property)
  (method_signature
    name: (identifier) @function.method)
]

[
  "type"
  "interface"
  "enum"
  "namespace"
  "module"
  "declare"
  "implements"
] @keyword.type

(global_declaration
  "global" @keyword.type)

[
  "abstract"
  "readonly"
  "private"
  "protected"
  "public"
  "override"
  "accessor"
] @keyword.modifier

[
  "keyof"
  "unique"
  "infer"
  "is"
  "satisfies"
  "asserts"
] @keyword.operator

(as_expression
  "as" @keyword.operator)

(type_operator
  "readonly" @keyword.operator)

(with_statement
  "with" @keyword)

"using" @keyword

[
  (import_declaration
    phase: "defer" @keyword.import)
  (import_call
    phase: "defer" @keyword.import)
  (import_declaration
    "type" @keyword.import)
  (import_alias_declaration
    "type" @keyword.import)
  (import_specifier
    "type" @keyword.import)
  (export_declaration
    "type" @keyword.import)
  (export_specifier
    "type" @keyword.import)
]

[
  (type_arguments
    [
      "<"
      ">"
    ] @punctuation.bracket)
  (type_parameters
    [
      "<"
      ">"
    ] @punctuation.bracket)
  (type_assertion
    [
      "<"
      ">"
    ] @punctuation.bracket)
]

(template_type_substitution
  [
    "${"
    "}"
  ] @punctuation.special)
