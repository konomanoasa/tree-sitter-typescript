[
  (comment_marker)
  (comment_text)
  "*/"
  "#!"
] @comment

[
  (identifier
    !part) @variable
  (identifier
    (identifier_text) @variable)
]

[
  (private_identifier
    !part) @variable.member
  (private_identifier
    (identifier_text) @variable.member)
]

[
  "true"
  "false"
] @boolean

"null" @constant.builtin

[
  "this"
  "super"
] @variable.builtin

"@" @attribute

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
  "let"
  "var"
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
] @keyword.conditional

[
  "for"
  "of"
  "while"
  "do"
] @keyword.repeat

"import" @keyword.import

[
  "static"
  "get"
  "set"
  "default"
  "export"
  "in"
  "out"
] @keyword.modifier

(switch_default
  "default" @keyword.conditional)

"function" @keyword.function

"class" @keyword.type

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

[
  "async"
  "await"
] @keyword.coroutine

[
  "instanceof"
  "typeof"
  "delete"
  "void"
  "new"
] @keyword.operator

[
  (binary_expression
    "in" @keyword.operator)
  (mapped_type
    "in" @keyword.operator)
]

[
  (constructor_type
    "new" @keyword.type)
  (construct_signature
    "new" @keyword.type)
]

[
  (conditional_expression
    ":" @operator)
  (conditional_type
    ":" @operator)
]

(for_in_statement
  "in" @keyword.repeat)

(meta_property
  [
    "target" @variable.member
    "meta" @variable.member
    (identifier
      !part) @variable.member
    (identifier
      (identifier_text) @variable.member)
  ])

(template_substitution
  [
    "$"
    "{"
    "}"
  ] @punctuation.special)

[
  (escape_sequence
    !value)
  (invalid_escape_sequence)
  (hex2_digits)
  (hex4_digits)
  (code_point)
] @string.escape

(escape_sequence
  [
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
    [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
  (decorated_parameter
    [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
  (decorated_parameter
    (assignment_pattern
      left: [
        (identifier
          !part) @variable.parameter
        (identifier
          (identifier_text) @variable.parameter)
      ]))
  (decorated_parameter
    (rest_pattern
      argument: [
        (identifier
          !part) @variable.parameter
        (identifier
          (identifier_text) @variable.parameter)
      ]))
  (arrow_function
    parameters: [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
  (formal_parameters
    (assignment_pattern
      left: [
        (identifier
          !part) @variable.parameter
        (identifier
          (identifier_text) @variable.parameter)
      ]))
  (formal_parameters
    (rest_pattern
      argument: [
        (identifier
          !part) @variable.parameter
        (identifier
          (identifier_text) @variable.parameter)
      ]))
  (_
    [
      "get"
      "set"
    ]
    parameter: [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
  (_
    [
      "get"
      "set"
    ]
    parameter: (assignment_pattern
      left: [
        (identifier
          !part) @variable.parameter
        (identifier
          (identifier_text) @variable.parameter)
      ]))
  (_
    [
      "get"
      "set"
    ]
    parameter: (rest_pattern
      argument: [
        (identifier
          !part) @variable.parameter
        (identifier
          (identifier_text) @variable.parameter)
      ]))
]

[
  (labelled_statement
    label: [
      (identifier
        !part) @label
      (identifier
        (identifier_text) @label)
    ])
  (continue_statement
    label: [
      (identifier
        !part) @label
      (identifier
        (identifier_text) @label)
    ])
  (break_statement
    label: [
      (identifier
        !part) @label
      (identifier
        (identifier_text) @label)
    ])
]

[
  (function_declaration
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (function_expression
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (async_function_declaration
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (async_function_expression
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (generator_declaration
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (generator_expression
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (async_generator_declaration
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
  (async_generator_expression
    name: [
      (identifier
        !part) @function
      (identifier
        (identifier_text) @function)
    ])
]

[
  (class_declaration
    name: [
      (identifier
        !part) @type.definition
      (identifier
        (identifier_text) @type.definition)
    ])
  (class_expression
    name: [
      (identifier
        !part) @type.definition
      (identifier
        (identifier_text) @type.definition)
    ])
]

(new_expression
  constructor: [
    (identifier
      !part) @type
    (identifier
      (identifier_text) @type)
  ])

[
  (property
    name: [
      (identifier
        !part) @property
      (identifier
        (identifier_text) @property)
      (string
        (string_content) @property)
    ])
  (class_field
    name: [
      (identifier
        !part) @variable.member
      (identifier
        (identifier_text) @variable.member)
      (string
        (string_content) @variable.member)
    ])
  (pair_pattern
    name: [
      (identifier
        !part) @property
      (identifier
        (identifier_text) @property)
      (string
        (string_content) @property)
    ])
  (assignment_pair
    name: [
      (identifier
        !part) @property
      (identifier
        (identifier_text) @property)
      (string
        (string_content) @property)
    ])
  (member_expression
    [
      "."
      "?."
    ]
    property: [
      (identifier
        !part) @variable.member
      (identifier
        (identifier_text) @variable.member)
    ])
]

(method_definition
  name: [
    (identifier
      !part) @function.method
    (identifier
      (identifier_text) @function.method)
    (string
      (string_content) @function.method)
    (private_identifier
      !part) @function.method
    (private_identifier
      (identifier_text) @function.method)
  ])

[
  (call_expression
    function: [
      (identifier
        !part) @function.call
      (identifier
        (identifier_text) @function.call)
    ])
  (tagged_template
    tag: [
      (identifier
        !part) @function.call
      (identifier
        (identifier_text) @function.call)
    ])
]

[
  (call_expression
    function: (member_expression
      [
        "."
        "?."
      ]
      property: [
        (identifier
          !part) @function.method.call
        (identifier
          (identifier_text) @function.method.call)
        (private_identifier
          !part) @function.method.call
        (private_identifier
          (identifier_text) @function.method.call)
      ]))
  (tagged_template
    tag: (member_expression
      [
        "."
        "?."
      ]
      property: [
        (identifier
          !part) @function.method.call
        (identifier
          (identifier_text) @function.method.call)
        (private_identifier
          !part) @function.method.call
        (private_identifier
          (identifier_text) @function.method.call)
      ]))
]

(member_expression
  "["
  property: [
    (identifier
      !part) @variable
    (identifier
      (identifier_text) @variable)
  ]
  "]")

(regex_literal
  "/" @punctuation.delimiter)

(regex_source_character) @string.regexp

[
  (regex_flags)
  (regex_regular_expression_modifiers)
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

(regex_assertion
  "$" @operator)

[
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
  (regex_decimal_digits) @number)

(regex_invalid_braced_quantifier
  (regex_decimal_digits) @number)

(regex_decimal_escape
  "\\" @string.special.symbol
  group: (regex_decimal_digits) @string.special.symbol)

(regex_identifier_text) @label

(regex_unicode_property_value_expression
  "=" @punctuation.delimiter)

[
  "\\u"
  "\\x"
  "\\c"
  "\\0"
  (regex_ascii_letter)
  (regex_control_escape)
  (regex_hex_digits)
  (regex_hex4_digits)
  (regex_octal_digits)
  (regex_source_character_identity_escape)
  (regex_class_control_letter)
  (regex_class_set_reserved_punctuator)
  (regex_syntax_character)
] @string.escape

(regex_legacy_octal_escape_sequence
  "\\" @string.escape)

(regex_class_escape
  [
    "\\b"
    "\\-"
  ] @string.escape)

(regex_class_set_character
  "\\b" @string.escape)

(regex_identity_escape
  "\\/" @string.escape)

(regex_extended_atom
  "\\" @string.regexp)

(regex_class_atom_no_dash
  "\\" @string.regexp)

(regex_class_atom
  "-" @string.regexp)

[
  "\\q"
  "\\k"
] @punctuation.special

((regex_character_class_escape) @character.special
  (#any-of? @character.special "\\d" "\\D" "\\s" "\\S" "\\w" "\\W"))

(regex_character_class_escape
  [
    "\\p"
    "\\P"
  ] @character.special)

[
  (regex_unicode_property_name)
  (regex_unicode_property_value)
  (regex_lone_unicode_property_name_or_value)
] @character.special

[
  "as"
  "defer"
  "from"
  "module"
  "namespace"
  "require"
  "source"
  "with"
] @keyword.import

(export_declaration
  [
    "default"
    "export"
  ] @keyword.import)

[
  (namespace_import
    alias: [
      (identifier
        !part) @module
      (identifier
        (identifier_text) @module)
    ])
  (namespace_export
    alias: [
      (identifier
        !part) @module
      (identifier
        (identifier_text) @module)
    ])
  (namespace_export
    alias: (string
      (string_content) @module))
]

(import_attribute
  key: [
    (identifier
      !part) @property
    (identifier
      (identifier_text) @property)
    (string
      (string_content) @property)
  ])

[
  (type_identifier
    !part) @type
  (type_identifier
    (identifier_text) @type)
]

[
  (nested_type_identifier
    module: [
      (type_identifier
        !part) @module
      (type_identifier
        (identifier_text) @module)
      (nested_type_identifier
        name: [
          (type_identifier
            !part) @module
          (type_identifier
            (identifier_text) @module)
        ])
    ])
  (namespace_declaration
    name: [
      (type_identifier
        !part) @module
      (type_identifier
        (identifier_text) @module)
      (nested_type_identifier
        name: [
          (type_identifier
            !part) @module
          (type_identifier
            (identifier_text) @module)
        ])
      (string
        (string_content) @module)
    ])
  (export_declaration
    name: [
      (identifier
        !part) @module
      (identifier
        (identifier_text) @module)
    ])
]

(predefined_type
  _ @type.builtin)

((predefined_type) @type.builtin
  (#eq? @type.builtin "intrinsic"))

[
  (interface_declaration
    name: [
      (type_identifier
        !part) @type.definition
      (type_identifier
        (identifier_text) @type.definition)
    ])
  (type_alias_declaration
    name: [
      (type_identifier
        !part) @type.definition
      (type_identifier
        (identifier_text) @type.definition)
    ])
  (type_parameter
    name: [
      (type_identifier
        !part) @type.definition
      (type_identifier
        (identifier_text) @type.definition)
    ])
  (infer_type
    name: [
      (type_identifier
        !part) @type.definition
      (type_identifier
        (identifier_text) @type.definition)
    ])
  (mapped_type
    name: [
      (type_identifier
        !part) @type.definition
      (type_identifier
        (identifier_text) @type.definition)
    ])
  (enum_declaration
    name: [
      (identifier
        !part) @type.definition
      (identifier
        (identifier_text) @type.definition)
    ])
]

[
  (type_predicate
    parameter: [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
  (asserts_predicate
    parameter: [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
  (typed_parameter
    name: [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
  (parameter_property
    name: [
      (identifier
        !part) @variable.parameter
      (identifier
        (identifier_text) @variable.parameter)
    ])
]

[
  (property_signature
    name: [
      (identifier
        !part) @variable.member
      (identifier
        (identifier_text) @variable.member)
      (string
        (string_content) @variable.member)
    ])
  (enum_member
    name: [
      (identifier
        !part) @constant
      (identifier
        (identifier_text) @constant)
      (string
        (string_content) @constant)
    ])
  (method_signature
    name: [
      (identifier
        !part) @function.method
      (identifier
        (identifier_text) @function.method)
      (private_identifier
        !part) @function.method
      (private_identifier
        (identifier_text) @function.method)
      (string
        (string_content) @function.method)
    ])
]

(namespace_declaration
  attributes: (object_type
    (property_signature
      name: [
        (identifier
          !part) @property
        (identifier
          (identifier_text) @property)
        (string
          (string_content) @property)
      ])))

[
  "type"
  "interface"
  "enum"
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
  "const"
  "declare"
] @keyword.modifier

[
  (lexical_declaration
    "const" @keyword)
  (for_statement
    "const" @keyword)
  (for_in_statement
    "const" @keyword)
  (for_of_statement
    "const" @keyword)
  (as_expression
    "const" @keyword)
  (type_assertion
    "const" @keyword)
]

(ambient_declaration
  "declare" @keyword.type)

[
  "keyof"
  "unique"
  "infer"
  "is"
  "satisfies"
  "asserts"
] @keyword.operator

[
  (as_expression
    "as" @keyword.operator)
  (mapped_type
    "as" @keyword.operator)
]

(type_operator
  "readonly" @keyword.operator)

(with_statement
  "with" @keyword)

"using" @keyword

[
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
    "$"
    "{"
    "}"
  ] @punctuation.special)
