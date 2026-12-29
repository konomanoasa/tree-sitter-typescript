import assert from "node:assert/strict";
import { test } from "node:test";
import data from "../unicode/properties.json" with { type: "json" };
import { leafText } from "./support/cst.js";
import { createParser } from "./support/parser.js";

test("escaped words retain their original ranges and grammatical roles", () => {
  const parser = createParser();
  const type = String.raw`\u0074ype`;
  const global = String.raw`globa\u{6c}`;
  const target = String.raw`t\u0061rget`;
  const meta = String.raw`\u006deta`;
  const parameter = String.raw`t\u{68}is`;
  const assertion = String.raw`\u0063onst`;
  const boundaries = new Map([
    [type, [0, 2, 6, 9]],
    [global, [0, 5, 7, 8, 10, 11]],
    [target, [0, 1, 3, 7, 11]],
    [meta, [0, 2, 6, 9]],
    [parameter, [0, 1, 3, 4, 6, 7, 9]],
    [assertion, [0, 2, 6, 10]],
  ]);
  for (const [source, owner, word, kind] of [
    [`function f(${parameter}: T) {}`, "this", parameter, "this"],
    [`x as ${assertion}`, "as_expression", assertion, "const"],
    [`new.${target}`, "meta_property", target, "target"],
    [`import.${meta}`, "meta_property", meta, "meta"],
    [`new.${meta}`, "meta_property", meta, "identifier"],
    [`import.${target}`, "meta_property", target, "identifier"],
    [`import ${type} {A} from "m";`, "import_declaration", type, "type"],
    [`import {${type} A} from "m";`, "import_specifier", type, "type"],
    [`export {${type} A} from "m";`, "export_specifier", type, "type"],
    [
      `import ${type} A = require("m");`,
      "import_alias_declaration",
      type,
      "type",
    ],
    [`import ${type} from "m";`, "import_clause", type, "identifier"],
    [`declare ${global}\n{}`, "global_declaration", global, "global"],
    [`${global} /* comment */ {}`, "global_declaration", global, "global"],
    [`${global}();`, "call_expression", global, "identifier"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const parent = root.descendantsOfType(owner)[0];
    const node = parent?.children.find((child) => child.type === kind);
    assert.ok(node, source);
    const start = source.indexOf(word);
    assert.deepEqual(
      [node.text, node.startIndex, node.endIndex, node.isNamed],
      [word, start, start + word.length, kind === "identifier"],
      source,
    );
    const leaves = node.children.flatMap((child) =>
      child.type === "escape_sequence" ? child.children : [child],
    );
    const offsets = boundaries.get(word);
    assert.ok(offsets);
    assert.deepEqual(
      leaves.map((child) => [child.startIndex - start, child.endIndex - start]),
      offsets.slice(1).map((end, index) => [offsets[index], end]),
      source,
    );
  }
  assert.equal(parser.parse(`export ${type} {A};`).rootNode.hasError, true);
});

test("a type annotation spans its colon and type", () => {
  const parser = createParser();
  const root = parser.parse("const x: T = y;").rootNode;
  assert.equal(root.hasError, false);
  const annotation = root
    .descendantsOfType("variable_declarator")[0]
    .childForFieldName("type");
  assert.ok(annotation);
  assert.deepEqual(
    [annotation.startIndex, annotation.endIndex, annotation.text],
    [7, 10, ": T"],
  );
});

test("slashed and interpolated expressions retain their operands", () => {
  const parser = createParser();
  const root = parser.parse(
    `const r = /a/; x / y; const s = \`v=\${x}\`;`,
  ).rootNode;
  assert.equal(root.hasError, false);
  const pattern = root
    .descendantsOfType("regex_literal")[0]
    .childForFieldName("pattern");
  const division = root.descendantsOfType("binary_expression")[0];
  const substitution = root.descendantsOfType("template_substitution")[0];
  assert.deepEqual(
    [
      pattern?.text,
      division.childForFieldName("operator")?.text,
      substitution.childForFieldName("expression")?.text,
    ],
    ["a", "/", "x"],
  );
});

test("TypeScript spaces separate tokens without ending a return statement or line comment", () => {
  const parser = createParser();
  for (const space of ["\u0085", "\u00A0", "\u200A", "\u200B", "\uFEFF"]) {
    const source = `let${space}q=1; function f(){return${space}123} //a${space}let r=2;`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const name = root
      .descendantsOfType("variable_declarator")[0]
      .childForFieldName("name");
    assert.deepEqual([name?.text, name?.startIndex], ["q", 4]);
    const statement = root.descendantsOfType("return_statement")[0];
    assert.equal(statement.childForFieldName("argument")?.text, "123");
    assert.equal(root.lastNamedChild?.text, `//a${space}let r=2;`);
  }
});

test("radix literals end at the last digit or bigint suffix before an adjacent operator", () => {
  const parser = createParser();
  for (const digits of ["0x1F", "0xA_B", "0o1", "0b1"]) {
    for (const suffix of ["", "n"]) {
      const literal = digits + suffix;
      const source = `x = ${literal}in y;`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const expression = root.descendantsOfType("binary_expression")[0];
      const left = expression.childForFieldName("left");
      const operator = expression.childForFieldName("operator");
      assert.equal(left?.type, suffix ? "bigint" : "number");
      assert.equal(left?.text, literal);
      assert.equal(operator?.text, "in");
      assert.equal(operator?.startIndex, 4 + literal.length);
    }
  }
  for (const source of [
    "1in y;",
    "1nin y;",
    "1.0in y;",
    "1e2in y;",
    "0x1Fas any;",
    "0x1 n;",
    "0b1/* gap */_0;",
    "0o1_ in y;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a non-ASCII identifier after an opening parenthesis or a function body is one leaf", () => {
  const parser = createParser();
  for (const { source, name, start } of [
    { source: "f(é);", name: "é", start: 2 },
    { source: "f(𐐀a);", name: "𐐀a", start: 2 },
    { source: "function f(é) {}", name: "é", start: 11 },
    { source: "function f() {}\né;", name: "é", start: 16 },
    { source: "class C { m() {}é }", name: "é", start: 16 },
    { source: "x = async (é) => 1;", name: "é", start: 11 },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const end = start + name.length;
    const leaf = root.descendantForIndex(start, end);
    assert.deepEqual(
      [leaf.type, leaf.text, leaf.startIndex, leaf.endIndex],
      ["identifier", name, start, end],
      source,
    );
  }
});

test("each left shift and comparison exposes one operator with its exact spelling and range", () => {
  const parser = createParser();
  for (const operator of ["<", "<=", "<<", "<<="]) {
    const source = `a${operator}b;`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const expr = root.namedChild(0)?.childForFieldName("expression");
    assert.equal(
      expr?.type,
      operator === "<<=" ? "assignment_expression" : "binary_expression",
    );
    const token = expr.childForFieldName("operator");
    assert.deepEqual(
      [
        token?.type,
        token?.text,
        token?.startIndex,
        token?.endIndex,
        token?.childCount,
      ],
      [operator, operator, 1, 1 + operator.length, 0],
    );
  }
});

test("escapes, names and repeat counts keep their source ranges across regexp modes", () => {
  const parser = createParser();
  {
    for (const flags of ["", "u", "v"]) {
      const body = String.raw`(?<word>ab){12,34}\k<word>\1\.\x41\u0041`;
      const root = parser.parse(`/${body}/${flags};`).rootNode;
      assert.equal(root.hasError, false);
      assert.deepEqual(leafText(root.descendantsOfType("regex_pattern")[0]), [
        "(",
        "?",
        "<",
        "word",
        ">",
        "a",
        "b",
        ")",
        "{",
        "12",
        ",",
        "34",
        "}",
        "\\k",
        "<",
        "word",
        ">",
        "\\",
        "1",
        "\\.",
        "\\x",
        "41",
        "\\u",
        "0041",
      ]);
    }
    const source = `new RegExp("ab+"); /\\p{Script=Greek}/u; /[a&&b]/v; \`\\x41\\u0041\\u{41}\${x}\`; type Name<T> = \`v\${T}\`;`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false);
    assert.deepEqual(root.descendantsOfType("regex_pattern").map(leafText), [
      ["\\p", "{", "Script", "=", "Greek", "}"],
      ["[", "a", "&&", "b", "]"],
    ]);
    assert.deepEqual(leafText(root.descendantsOfType("string")[0]), [
      '"',
      "ab+",
      '"',
    ]);
    assert.deepEqual(leafText(root.descendantsOfType("template_string")[0]), [
      "`",
      "\\x",
      "41",
      "\\u",
      "0041",
      "\\u",
      "{",
      "41",
      "}",
      "$",
      "{",
      "x",
      "}",
      "`",
    ]);
    const sub = root.descendantsOfType("template_type_substitution")[0];
    assert.deepEqual(leafText(sub), ["$", "{", "T", "}"]);
    assert.equal(sub.childForFieldName("type")?.text, "T");
  }
});

test("comment markers and bodies retain their ranges next to templates and regular expressions", () => {
  const parser = createParser();
  const source = `#!run\r\n/*a**b*/const x = \`\${ /a/.source }\`; /**/ // note\u2028//`;
  const root = parser.parse(source).rootNode;
  assert.equal(root.hasError, false);
  const comments = root.descendantsOfType(["comment", "hashbang_comment"]);
  assert.deepEqual(
    comments.map((node) => node.children.map((c) => c.text)),
    [
      ["#!", "run"],
      ["/*", "a**b", "*/"],
      ["/*", "*/"],
      ["//", " note"],
      ["//"],
    ],
  );
});

test("comment delimiters do not combine nested generic closers", () => {
  const root = createParser().parse("type X = Box<Inner<T/*x*/>>;").rootNode;
  assert.equal(root.hasError, false);
  const ends = [];
  function visit(node) {
    if (!node.childCount && node.text.includes(">")) ends.push(node.text);
    for (const c of node.children) visit(c);
  }
  visit(root);
  assert.deepEqual(ends, [">", ">"]);
});

test("identifier escapes have the same boundaries as string escapes", () => {
  const parser = createParser();
  const root = parser.parse(
    "const a\\u0062c = 'a\\u0062c'; class X { #a\\u{62}c; } type a\\u{62}c = string;",
  ).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root
      .descendantsOfType([
        "identifier",
        "string",
        "private_identifier",
        "type_identifier",
      ])
      .filter((node) => node.isNamed)
      .map(leafText),
    [
      ["a", "\\u", "0062", "c"],
      ["'", "a", "\\u", "0062", "c", "'"],
      ["X"],
      ["#a", "\\u", "{", "62", "}", "c"],
      ["a", "\\u", "{", "62", "}", "c"],
    ],
  );
});

test("function declarations, default exports and expressions retain their function kind", () => {
  const parser = createParser();
  for (const [head, kind] of [
    ["function", "function"],
    ["async function", "async_function"],
    ["function*", "generator"],
    ["async function*", "async_generator"],
  ]) {
    for (const { source, type, name } of [
      {
        source: `${head} f<T>(): T {}`,
        type: `${kind}_declaration`,
        name: "f",
      },
      {
        source: `export default ${head}<T>(): T {}`,
        type: `${kind}_declaration`,
      },
      {
        source: `const fn = ${head} f<T>(): T {};`,
        type: `${kind}_expression`,
        name: "f",
      },
    ]) {
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const fn = root.descendantsOfType(type)[0];
      assert.ok(fn, source);
      assert.equal(fn.childForFieldName("name")?.text, name);
      assert.equal(fn.childForFieldName("type_parameters")?.text, "<T>");
      assert.equal(fn.childForFieldName("return_type")?.text, ": T");
    }
  }
});

test("iteration heads keep complete expressions before checking assignability", () => {
  const parser = createParser();
  for (const [head, operator, kind] of [
    ["for", "in", "for_in_statement"],
    ["for", "of", "for_of_statement"],
    ["for await", "of", "for_of_statement"],
  ]) {
    for (const [left, type] of [
      ["++x", "update_expression"],
      ["x++", "update_expression"],
      ["-x", "unary_expression"],
      ["a + b", "binary_expression"],
      ["a = b", "assignment_expression"],
      ["a, b", "sequence_expression"],
      ["a ? b in c : d", "conditional_expression"],
      ["await x", "await_expression"],
      ["yield x", "yield_expression"],
    ]) {
      const source = `${head} (${left} ${operator} y);`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const loop = root.firstNamedChild;
      assert.equal(loop?.type, kind, source);
      const target = loop?.childForFieldName("left");
      assert.equal(target?.type, type, source);
      assert.equal(target?.text, left, source);
      assert.equal(loop?.childForFieldName("right")?.text, "y", source);
    }
    for (const left of ["++-x", "a +", "a,", "x =>"]) {
      const source = `${head} (${left} ${operator} y);`;
      assert.equal(parser.parse(source).rootNode.hasError, true, source);
    }
  }
});

test("iteration targets prefer patterns and retain other complete literals", () => {
  const parser = createParser();
  for (const [source, left, expected] of [
    ["for ([a + b] of y) {}", "[a + b]", "array"],
    ["for ([x = a + b] of y) {}", "[x = a + b]", "assignment_array_pattern"],
    ["for ({x = 0, p: a + b} in y) {}", "{x = 0, p: a + b}", "object"],
    [
      "for ({x = 0, p: a} in y) {}",
      "{x = 0, p: a}",
      "assignment_object_pattern",
    ],
    ["for await ([{x = 0}, a + b] of y) {}", "[{x = 0}, a + b]", "array"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const target = root.namedChild(0)?.childForFieldName("left");
    assert.equal(target?.type, expected, source);
    assert.equal(target?.text, left, source);
  }
  for (const source of [
    "for (const [a + b] of y) {}",
    "for ({p: a + } in y) {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("nested literals can be parameter defaults of an arrow function with a return type", () => {
  const parser = createParser();
  for (const [source, outer, inner] of [
    ["(a = [b, [c]]): T => d;", "[b, [c]]", "[c]"],
    ["x = async (a = { b: [1] }): Promise<T> => c;", "{ b: [1] }", "[1]"],
    ["x = <T>({ a = [b, [c]] }): T => d;", "[b, [c]]", "[c]"],
    [
      "function* f() { yield (a = [b, { c }]): T => d; }",
      "[b, { c }]",
      "{ c }",
    ],
    ["x = y ? (a = [b, [c]]) : T => d;", "[b, [c]]", "[c]"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(root.descendantsOfType("arrow_function").length, 1, source);
    assert.deepEqual(
      root.descendantsOfType(["array", "object"]).map((node) => node.text),
      [outer, inner],
      source,
    );
  }
});

test("a destructuring target is a pattern inside a parameter default and after a line break", () => {
  const parser = createParser();
  for (const [source, ...patterns] of [
    ["x = (a, b = [[a, { a } = a]]): T => c;", "{ a }"],
    ["x = (a = { b, c: [d] = e } = f): T => g;", "{ b, c: [d] = e }", "[d]"],
    ["x =\n[a,\n[b]] = c;", "[a,\n[b]]", "[b]"],
    ["for (\n[a] of b);", "[a]"],
    ["[[a + b] = c] = d;"],
    ["({ ...{ a } } = b);"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType([
          "assignment_array_pattern",
          "assignment_object_pattern",
        ])
        .map((node) => node.text),
      patterns,
      source,
    );
  }
});

test("a division or a regular expression inside a pattern does not hide its end", () => {
  const parser = createParser();
  for (const [source, type] of [
    ["[a = {} / b, [c]] = d;", "assignment_array_pattern"],
    ["[a = {} / /]/.b, [c]] = d;", "assignment_array_pattern"],
    ["[[a = {} / b].c] = d;", "assignment_array_pattern"],
    ["({ a = <T>{} / b, c: [d] } = e);", "assignment_object_pattern"],
    ["[a = () => { let b: T\n/]/ }] = c;", "assignment_array_pattern"],
    ["[a = () => { b: while (c) /]/ }] = d;", "assignment_array_pattern"],
    ["[a = {} / b, c + d] = e;", "array"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const assignment = root.descendantsOfType("assignment_expression")[0];
    assert.equal(assignment?.childForFieldName("left")?.type, type, source);
  }
});

test("iteration declarations distinguish a binding named of from an empty list", () => {
  const parser = createParser();
  for (const keyword of ["let", "const", "var", "await using"]) {
    for (const [head, binding, right] of [
      ["of x", "", "x"],
      ["of of", "", "of"],
      ["of of x", "of", "x"],
      ["of in x.y", "of", "x.y"],
    ]) {
      const source = `for (${keyword} ${head});`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const loop = root.namedChild(0);
      assert.ok(loop);
      const left = loop.childrenForFieldName("left");
      const expected = keyword.split(" ");
      if (binding) expected.push(binding);
      assert.deepEqual(
        left.map((node) => node.text),
        expected,
        source,
      );
      assert.deepEqual(
        left.filter((node) => node.isNamed).map((node) => node.type),
        binding ? ["variable_declarator"] : [],
        source,
      );
      assert.equal(loop.childForFieldName("right")?.text, right, source);
    }
    const source = `for (${keyword} of x.y);`;
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
});

test("a using binding named of can start on the next line in a header with three clauses", () => {
  const parser = createParser();
  for (const binding of ["of", "of = x", "of: T"]) {
    const source = `for (using\n${binding};;);`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const loop = root.firstNamedChild;
    assert.equal(loop?.type, "for_statement", source);
    assert.deepEqual(
      loop?.childrenForFieldName("initializer").map(({ text }) => text),
      ["using", binding],
      source,
    );
  }
  for (const head of ["using\nx;;", "await using\nof;;", "using\n{ of } of x"])
    assert.equal(parser.parse(`for (${head});`).rootNode.hasError, true, head);
});

test("a using declaration after a modifier can bind of without an initializer", () => {
  const parser = createParser();
  for (const { source, names } of [
    { source: "export using of", names: ["of"] },
    { source: "declare using of\nx;", names: ["of"] },
    { source: "static using of, x;", names: ["of", "x"] },
    { source: "async using of!: T;", names: ["of"] },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType("variable_declarator")
        .map((node) => node.childForFieldName("name")?.text),
      names,
      source,
    );
  }
  for (const source of ["export using\nof;", "export using of x;"])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("for headers keep each binding with its own type and initializer", () => {
  const parser = createParser();
  for (const keyword of ["var", "let", "const", "using", "await using"]) {
    for (const [start, end, kind, field] of [
      ["for", "; x; step()", "for_statement", "initializer"],
      ["for", " in obj", "for_in_statement", "left"],
      ["for", " of items", "for_of_statement", "left"],
      ["for await", " of items", "for_of_statement", "left"],
    ]) {
      const source = `${start} (${keyword} x: T = a, y = b${end}) {}`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const loop = root.namedChild(0);
      assert.ok(loop);
      assert.equal(loop.type, kind, source);
      const nodes = loop.childrenForFieldName(field);
      assert.deepEqual(
        nodes.map((node) => node.text),
        [...keyword.split(" "), "x: T = a", ",", "y = b"],
        source,
      );
      assert.deepEqual(
        nodes
          .filter((node) => node.type === "variable_declarator")
          .map((node) =>
            ["name", "type", "value"].map(
              (key) => node.childForFieldName(key)?.text,
            ),
          ),
        [
          ["x", ": T", "a"],
          ["y", undefined, "b"],
        ],
        source,
      );
      if (kind === "for_statement") {
        assert.equal(loop.childForFieldName("update")?.text, "step()");
        assert.equal(loop.children.filter((n) => n.type === ";").length, 2);
      }
    }
  }
});

test("loop separators follow complete declarators and distinguish a trailing comma from a binding", () => {
  const parser = createParser();
  for (const [source, expected] of Object.entries({
    "for (let in x.y);": ["let"],
    "for (const in x.y);": ["const"],
    "for (var in x.y);": ["var"],
    "for (let x, in obj);": ["let", "x", ","],
    "for (let x, of of xs);": ["let", "x", ",", "of"],
    "for (using of = value of xs);": ["using", "of = value"],
    "for (using {x}, [y] of xs);": ["using", "{x}", ",", "[y]"],
    "for (const x = (k in obj) of xs);": ["const", "x = (k in obj)"],
  })) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root.firstNamedChild
        ?.childrenForFieldName("left")
        .map((node) => node.text),
      expected,
      source,
    );
  }
  for (const source of [
    "for (let x, of xs);",
    "for (let x = in obj);",
    "for (var x,,y of xs);",
    "for (let x = k in obj of xs);",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("nullish coalescing and disjunction share precedence below conjunction", () => {
  const parser = createParser();
  for (const [source, left, operator, right] of [
    ["x || y ?? z", "x || y", "??", "z"],
    ["x ?? y || z", "x ?? y", "||", "z"],
    ["x && y ?? z", "x && y", "??", "z"],
    ["x ?? y && z", "x", "??", "y && z"],
    ["x ?? y ?? z", "x ?? y", "??", "z"],
    ["x ?? (y || z)", "x", "??", "(y || z)"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const expr = root.firstNamedChild?.childForFieldName("expression");
    assert.equal(expr?.type, "binary_expression", source);
    assert.equal(expr?.childForFieldName("left")?.text, left, source);
    assert.equal(expr?.childForFieldName("operator")?.text, operator, source);
    assert.equal(expr?.childForFieldName("right")?.text, right, source);
  }
  for (const source of ["x ?? || z", "x && ?? z", "x ?? y ||"])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a modifier name before a word operator on the same line starts an expression", () => {
  const parser = createParser();
  for (const word of [
    "public",
    "private",
    "protected",
    "static",
    "readonly",
    "accessor",
    String.raw`\u0070ublic`,
  ])
    for (const [operator, type] of [
      ["as", "as_expression"],
      ["satisfies", "satisfies_expression"],
      ["in", "binary_expression"],
      ["instanceof", "binary_expression"],
    ]) {
      const expression = `${word} ${operator} T`;
      const root = parser.parse(`${expression};`).rootNode;
      assert.equal(root.hasError, false, expression);
      const value = root.firstNamedChild?.childForFieldName("expression");
      assert.equal(value?.type, type, expression);
      assert.equal(value?.text, expression);
    }
});

test("only a line break permits throw to end without an argument", () => {
  const parser = createParser();
  for (const source of [
    "throw",
    "throw;",
    "throw /**/;",
    "throw // no terminator",
    "throw\u0085;",
    "{ throw }",
    "throw x + ;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "throw\n",
    "throw\r",
    "throw\u2028",
    "throw\u2029",
    "throw // comment\r\n",
    "{ throw\n}",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const statement = root.descendantsOfType("throw_statement")[0];
    assert.equal(statement?.childForFieldName("argument"), null, source);
  }
});

test("throw owns an explicit semicolon on the next line before else", () => {
  const root = createParser().parse(
    "if (failed) throw\n; else recover();",
  ).rootNode;
  assert.equal(root.hasError, false);
  const branch = root.firstNamedChild?.childForFieldName("consequence");
  assert.equal(branch?.type, "throw_statement");
  assert.deepEqual(
    branch?.children.map((child) => child.type),
    ["throw", ";"],
  );
});

test("a modifier name starts an expression unless a declaration follows", () => {
  const parser = createParser();
  for (const source of [
    "public /*\n*/ in obj;",
    "static\ninstanceof C;",
    "export default protected as T;",
    "abstract as T; async as T; override as T; declare as T;",
    "public.x; static(); readonly + x;",
    "async public => 1;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
  const source = String.raw`public \u0061s T;`;
  assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("yield takes an object literal as its operand wherever an expression can end", () => {
  const parser = createParser();
  for (const body of [
    "yield {};",
    "x = yield {};",
    "return yield {};",
    "throw yield {};",
    "let x = yield {};",
    "for (x = yield {};;);",
    "switch (yield {}) { case yield {}: }",
    "class C { [yield {}] = 1 }",
  ]) {
    const root = parser.parse(`function* f() { ${body} }`).rootNode;
    assert.equal(root.hasError, false, body);
    for (const node of root.descendantsOfType("yield_expression"))
      assert.equal(node.childForFieldName("argument")?.type, "object", body);
  }
});

test("only an operator that can continue an expression follows it after a comment or a line break", () => {
  const parser = createParser();
  for (const { source, statements } of [
    { source: "a/*c*//b;", statements: 1 },
    { source: "a/**//*c*//=b;", statements: 1 },
    { source: "x as T/*c*//b;", statements: 1 },
    { source: "x => a/*c*//b;", statements: 1 },
    { source: "x => a /b/c;", statements: 1 },
    { source: "x => a\n.5;", statements: 2 },
    { source: "x as T\n.5;", statements: 2 },
    { source: "x\n/=a;", statements: 1 },
    { source: "x + y\n/=a/;", statements: 2 },
    { source: "x++\n/=a/;", statements: 2 },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("expression_statement").length,
      statements,
      source,
    );
  }
  for (const source of [
    "x => a .5;",
    "x as T.5;",
    "x => {} / a;",
    "x\n/=a/;",
    "f()\n/=a/;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a single equals sign follows a function expression but no block or declaration", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: false,
      sources: [
        "{} = x;",
        "if (a) {} = x;",
        "function f() {} = x;",
        "a = () => {} = x;",
      ],
    },
    {
      valid: true,
      sources: [
        "a = function () {} = x;",
        "a = async function* () {} += x;",
        "a = function () {} == x;",
        "a = function () {}.b = x;",
        "a = class {} = x;",
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("a brace on the line after parentheses begins a block", () => {
  const parser = createParser();
  for (const source of [
    "(a)\n{}",
    "(this = a, b)\n{}",
    "({ a: 1 })\n{}",
    "x = (a = b < c)\n{}",
    "async (a)\n{}",
    "async<T>(a)\n{}",
    "<T>(a)\n{}",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root.namedChildren.map((node) => node.type),
      ["expression_statement", "statement_block"],
      source,
    );
  }
  for (const source of ["()\n{}", "(a) {}", "(a?)\n{}"])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a modifier introduces the first parameter of an arrow function and a function type", () => {
  const parser = createParser();
  for (const [parameter, name] of [
    ["public {a}", "{a}"],
    ["public readonly [a]", "[a]"],
    ["readonly /* gap */ ...rest: T[]", "rest"],
    ["public /*\n*/ {x}", "{x}"],
    ["async x", "x"],
    ["public as", "as"],
    ["public in x", "x"],
  ])
    for (const source of [
      `(${parameter}) => 1;`,
      `async (${parameter}) => 1;`,
      `<T>(${parameter}) => 1;`,
      `type F = (${parameter}) => void;`,
    ]) {
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const property = root.descendantsOfType("parameter_property")[0];
      assert.equal(property?.childForFieldName("name")?.text, name, source);
    }
  for (const source of [
    "(x, public {a}) => 1;",
    "(x, async y, in z) => 1;",
    "(x, export ...y) => 1;",
    "(export {a}) => 1;",
    "(default @d x) => 1;",
    "(public: T) => 1;",
    "(async) => 1;",
    "(public [a]);",
    "<T>(public [a]) => 1;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
  for (const source of ["(public [a]) => 1;", "async (public [a]) => 1;"])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("await and yield cannot begin the parameters of an arrow function where they are operators", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: false,
      sources: [
        "async function f() { (await) => 1; }",
        "async function f() { async (await: T) => 1; }",
        "function* f() { (yield, a) => 1; }",
      ],
    },
    {
      valid: true,
      sources: [
        "(await) => 1;",
        "async function f() { (a, await) => 1; }",
        "async function f() { (...await) => 1; }",
        "async function f() { (public await) => 1; }",
        "async function f() { <T>(await) => 1; }",
        "function* f() { type F = (yield) => void; }",
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("only the function that async modifies is asynchronous", () => {
  const parser = createParser();
  for (const { source, operands } of [
    {
      source: "async public function f() { await(a); }",
      operands: ["(a)"],
    },
    {
      source:
        "async export function f() { await(a); } function g() { await(b); }",
      operands: ["(a)"],
    },
    {
      source: "async public class C { m() { await(a); } }",
      operands: [],
    },
    {
      source: "async declare let x; function f() { await(a); }",
      operands: [],
    },
    { source: "async\npublic function f() { await(a); }", operands: [] },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType("await_expression")
        .map((node) => node.childForFieldName("argument")?.text),
      operands,
      source,
    );
  }
});

test("the token after the matching parenthesis decides between parameters and an assignment", () => {
  const parser = createParser();
  for (const value of [
    '")"',
    String.raw`'\')'`,
    `\`)\${")"}\``,
    "/[)]/",
    "b / 2 /* ) */",
    "// )\nb",
    "b.if / 2",
    "b++ / 2",
    "{} / 2",
    "({ b: [c] })",
    "(b) => c",
    "<T>(b)",
    "0xe+/[)]/.source",
    "b<T> / 2",
    "b as void / 2",
    "b as () => void / 2",
    "b as if / 2",
    "b as T? / 2",
    "b as * / 2",
    "() => { type B = if\n(c) / 2 }",
    '() => { let b: T\n/"/ }, c = "}) + "',
    '() => { b: while (c) /"/ }, c = "}) + "',
    'async () => { for await (b of c) /"/ }, c = "}) + "',
    '() => { b\n++/"/.c }, c = "}) + "',
    '() => { b\n!/"/ }, c = "}) + "',
    '() => { import b from /"/ }, c = "}) + "',
    '() => { import source /"/ }, c = "}) + "',
    'class B implements /"/ {}, c = "}) + "',
  ]) {
    const list = `(a = ${value})`;
    const parameters = parser.parse(`x = ${list} => c / d;`).rootNode;
    assert.equal(parameters.hasError, false, value);
    assert.equal(
      parameters
        .descendantsOfType("arrow_function")[0]
        ?.childForFieldName("parameters")?.text,
      list,
    );
    const assignment = parser.parse(`x = ${list} / d;`).rootNode;
    assert.equal(assignment.hasError, false, value);
    assert.equal(
      assignment.descendantsOfType("parenthesized_expression")[0]?.text,
      list,
    );
  }
  for (const name of [".5", "1e+5", "1n", '"b"', "[b]", "if"]) {
    const source = `({ ${name}: x }) => 1;`;
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
  }
});

test("an object rest element in parameters names a binding or a property with a value", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "({ ...a }) => 1;",
        "({ ...a = b }) => 1;",
        "({ ...a: b }) => 1;",
        '({ ..."a": b }) => 1;',
        "({ ...#p: b }) => 1;",
        "({ ...[a]: b }) => 1;",
      ],
    },
    { valid: false, sources: ["({ ...{ a } }) => 1;", "({ ...[a] }) => 1;"] },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("yield is a name in an async function or a static block inside a generator", () => {
  const parser = createParser();
  for (const body of [
    "async () => { yield\n(x); };",
    "async () => yield\n(x);",
    "async function f() { yield\n(x); }",
    "class C { async m() { yield\n(x); } }",
    "class C { static { yield\n(x); } }",
    "async (a = yield\n(x)) => a;",
  ]) {
    const source = `function* g() { ${body} }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("call_expression")[0]?.text,
      "yield\n(x)",
      source,
    );
  }
  const source = "function* g() { async function* f() { yield\n(x); } }";
  const root = parser.parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.equal(root.descendantsOfType("yield_expression")[0]?.text, "yield");
});

test("await at the head of for is a name in an ordinary function unless it declares", () => {
  const parser = createParser();
  for (const { head, type, text } of [
    { head: "await;;", type: "identifier", text: "await" },
    { head: "await => 1;;", type: "arrow_function", text: "await => 1" },
    { head: "await(a);;", type: "call_expression", text: "await(a)" },
    { head: "await / a of b", type: "binary_expression", text: "await / a" },
    { head: "await a of b", type: "await_expression", text: "await a" },
  ]) {
    const source = `function f() { for (${head}); }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const loop = root.descendantsOfType(["for_statement", "for_of_statement"]);
    const expression =
      loop[0]?.childForFieldName("initializer") ??
      loop[0]?.childForFieldName("left");
    assert.equal(expression?.type, type, source);
    assert.equal(expression?.text, text, source);
  }
  for (const declaration of ["await using a of b", "await\nusing a of b"]) {
    const source = `function f() { for (${declaration}); }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("variable_declarator")[0]?.text,
      "a",
      source,
    );
  }
});

test("await and yield in an ordinary function operate on a number but divide by it after a slash", () => {
  const parser = createParser();
  for (const name of ["await", "yield"])
    for (const [expression, type] of [
      [`${name} 1`, `${name}_expression`],
      [`${name} .5`, `${name}_expression`],
      [`${name} /1`, "binary_expression"],
      [`${name} /.5 / a`, "binary_expression"],
    ]) {
      const source = `function f() { x = ${expression}; }`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const right = root
        .descendantsOfType("assignment_expression")[0]
        ?.childForFieldName("right");
      assert.equal(right?.type, type, source);
      assert.equal(right?.text, expression, source);
    }
});

test("a pattern that the compiler cannot parse without an error is a parenthesized return type", () => {
  const parser = createParser();
  for (const type of ["{ [K in keyof T]: b }", "{ [k: string]: T }"])
    assert.equal(
      parser
        .parse(`x = (a): (${type}) => c;`)
        .rootNode.descendantsOfType("parenthesized_type")[0]?.text,
      `(${type})`,
    );
  const pattern = "x = (a): ({ [K in A]: b }) => c";
  assert.equal(parser.parse(`${pattern};`).rootNode.hasError, true);
  assert.equal(parser.parse(`${pattern} => d;`).rootNode.hasError, false);
});

test("a colon after parentheses starts a return type only when an arrow follows the type", () => {
  const parser = createParser();
  for (const [alternative, type] of [
    ["{ b: c }"],
    ["{ b: c } => d : e", "{ b: c }"],
    ["b[0]"],
    ["b[] => d : e", "b[]"],
    ["b<c>(d)"],
    ["b<c> => d : e", "b<c>"],
    [`\`b\${c}\``],
    ["-1"],
    ["-1 => d : e", "-1"],
    ["([b, c]) => d"],
    ["([b, c]) => d => e : f", "([b, c]) => d"],
    ["{ b() {} }"],
    ["b is c => d : e", "b is c"],
    ["b ? c => d : e"],
    ["keyof ?b => d : e", "keyof ?b"],
  ]) {
    const source = `x = y ? (a) : ${alternative};`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.descendantsOfType("conditional_expression")[0];
    const consequence = node.childForFieldName("consequence");
    assert.equal(
      consequence?.type,
      type ? "arrow_function" : "parenthesized_expression",
      source,
    );
    assert.equal(
      consequence?.childForFieldName("return_type")?.text,
      type && `: ${type}`,
      source,
    );
    if (!type)
      assert.equal(node.childForFieldName("alternative")?.text, alternative);
  }
});

test("a typed arrow function in the true branch ends in front of the colon in any layout", () => {
  const parser = createParser();
  for (const [source, ...arrows] of [
    ["x = a ? (b): T => (c) : U => d;", "(b): T => (c)", "U => d"],
    ["x = a ? (b): T => ({ b }) : c => d;", "(b): T => ({ b })", "c => d"],
    ["x = a ? (b): T => { c } : U => d;", "(b): T => { c }", "U => d"],
    [
      "x = a ? ({ b }: B): T => (c) : U => d;",
      "({ b }: B): T => (c)",
      "U => d",
    ],
    ["x = a ? <V>(b): T => (c) : U => d;", "<V>(b): T => (c)", "U => d"],
    ["x = a ? async (b): T => (c) : U => d;", "async (b): T => (c)", "U => d"],
    [
      "x = a ? async <V>(b): T => (c) : U => d;",
      "async <V>(b): T => (c)",
      "U => d",
    ],
    [
      "x = a ? (b = {} / 1): T => (c) : U => d;",
      "(b = {} / 1): T => (c)",
      "U => d",
    ],
    ["x = a ? a ? (b): T => c : (d) : U => e;", "(b): T => c", "U => e"],
    ["x = a ? b ? (c: C): T => d : e : f;", "(c: C): T => d"],
    ["x = a ? (b) : T => { c };", "T => { c }"],
    ["x = a ? (readonly[b]) : T => c;", "T => c"],
    [
      "x = a ? (b) : T => a ? (c): U => d : (e);",
      "T => a ? (c): U => d : (e)",
      "(c): U => d",
    ],
    [
      "x = a ? (b) : T => () => (c): U => d;",
      "T => () => (c): U => d",
      "() => (c): U => d",
      "(c): U => d",
    ],
    [
      "x = a ? async (b) : T => (await = c): U => d;",
      "T => (await = c): U => d",
      "(await = c): U => d",
    ],
  ])
    for (const [gap, inserted] of [
      [" ", " "],
      [" : ", ":"],
      [": ", "/* c */ :\n"],
      ["(", "(\n"],
    ]) {
      const text = source.replaceAll(gap, inserted);
      const root = parser.parse(text).rootNode;
      assert.equal(root.hasError, false, text);
      assert.deepEqual(
        root.descendantsOfType("arrow_function").map((node) => node.text),
        arrows.map((arrow) => arrow.replaceAll(gap, inserted)),
        text,
      );
    }
});

test("parentheses with a return type stay an arrow function where no colon can follow", () => {
  const parser = createParser();
  for (const { source, hasError } of [
    { source: "switch (a) { case (b): T => c: d }", hasError: false },
    { source: "switch (a) { case (b): T => c }", hasError: true },
    { source: "x = a ? b ? (c): T => d : e : f;", hasError: false },
    { source: "x = a ? b ? (c): T => d : e;", hasError: true },
    { source: "x = a ? (b: B): T => c : d;", hasError: false },
    { source: "x = a ? (b: B): T => c;", hasError: true },
  ])
    assert.equal(parser.parse(source).rootNode.hasError, hasError, source);
});

test("angle brackets without type parameters start an assertion or a call in the true branch", () => {
  const parser = createParser();
  for (const [source, type, consequence, alternative] of [
    ["x = a ? <V>(b): T => c : d;", "arrow_function", "<V>(b): T => c", "d"],
    [
      "x = a ? <{}>(b) : T => (c): U => d;",
      "type_assertion",
      "<{}>(b)",
      "T => (c): U => d",
    ],
    [
      "x = a ? b ? <T[]>(c) : U => d : e;",
      "type_assertion",
      "<T[]>(c)",
      "U => d",
    ],
    [
      "x = a ? async <>(b) : T => (c): U => d;",
      "call_expression",
      "async <>(b)",
      "T => (c): U => d",
    ],
    [
      "x = a ? b ? async <V[]>(c) : T => d : e;",
      "call_expression",
      "async <V[]>(c)",
      "T => d",
    ],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.descendantsOfType("conditional_expression").at(-1);
    const branch = node?.childForFieldName("consequence");
    assert.equal(branch?.type, type, source);
    assert.equal(branch?.text, consequence, source);
    assert.equal(
      node?.childForFieldName("alternative")?.text,
      alternative,
      source,
    );
  }
});

test("async begins an arrow function only if an arrow follows its parameters", () => {
  const parser = createParser();
  for (const { type, sources } of [
    {
      type: "call_expression",
      sources: [
        "async(...x);",
        "async(a, ...x);",
        "async(a, async function () {});",
        "x ? async() : y;",
        "x ? async(a) : y;",
      ],
    },
    {
      type: "arrow_function",
      sources: ["async(...x) => 1;", "x ? async() : y => 1 : z;"],
    },
  ])
    for (const source of sources) {
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const nodes = root.descendantsOfType([
        "call_expression",
        "arrow_function",
      ]);
      assert.deepEqual(
        nodes.map((node) => node.type),
        [type],
        source,
      );
    }
});

test("an angle bracket after async starts an arrow function only with complete type parameters", () => {
  const parser = createParser();
  for (const { source, types } of [
    {
      source: "f(async < a, () => b);",
      types: ["binary_expression", "arrow_function"],
    },
    {
      source: "f(async < a.b, (c) => d > e);",
      types: ["binary_expression", "arrow_function"],
    },
    { source: "f(async<T, () => U>(x));", types: ["call_expression"] },
    { source: "f(async<T, U>(x));", types: ["call_expression"] },
    { source: "f(async<T, U>(x) => y);", types: ["arrow_function"] },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const [list] = root.descendantsOfType("arguments");
    assert.deepEqual(
      list?.namedChildren.map((node) => node.type),
      types,
      source,
    );
  }
});

test("decorators and modifiers keep their order on the declaration", () => {
  const parser = createParser();
  for (const { source, type, prefix } of [
    {
      source: "@x public class D {}",
      type: "class_declaration",
      prefix: ["@x", "public", "class"],
    },
    {
      source: "@x default class D {}",
      type: "class_declaration",
      prefix: ["@x", "default", "class"],
    },
    {
      source: "@x static\nreadonly interface I {}",
      type: "interface_declaration",
      prefix: ["@x", "static", "readonly", "interface"],
    },
    {
      source: "@a<T>() @b type T = number;",
      type: "type_alias_declaration",
      prefix: ["@a<T>()", "@b", "type"],
    },
    {
      source: "@x default @y enum E {}",
      type: "enum_declaration",
      prefix: ["@x", "default", "@y", "enum"],
    },
    {
      source: "@x default async function*() {}",
      type: "async_generator_declaration",
      prefix: ["@x", "default", "async", "function", "*"],
    },
    {
      source: "@x override namespace N {}",
      type: "namespace_declaration",
      prefix: ["@x", "override", "namespace"],
    },
    { source: "@x var y;", type: "variable_statement", prefix: ["@x", "var"] },
    {
      source: "@x using [y] = z;",
      type: "lexical_declaration",
      prefix: ["@x", "using"],
    },
    {
      source: "@x import a = b;",
      type: "import_alias_declaration",
      prefix: ["@x", "import"],
    },
    {
      source: "@x import('m');",
      type: "import_declaration",
      prefix: ["@x", "import", "('m')"],
    },
    {
      source: '@x<T> import a from "m";',
      type: "import_declaration",
      prefix: ["@x<T>", "import"],
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.firstNamedChild;
    assert.equal(node?.type, type, source);
    assert.deepEqual(
      node?.children.slice(0, prefix.length).map((child) => child.text),
      prefix,
      source,
    );
    assert.equal(node?.firstNamedChild?.type, "decorator", source);
  }
});

test("an export owns only the decorators before export", () => {
  const parser = createParser();
  for (const { source, outer, inner, type } of [
    {
      source: "@a export class D {}",
      outer: ["@a"],
      inner: [],
      type: "class_declaration",
    },
    {
      source: "export @b enum E {}",
      outer: [],
      inner: ["@b"],
      type: "enum_declaration",
    },
    {
      source: "@a export default @b function() {}",
      outer: ["@a"],
      inner: ["@b"],
      type: "function_declaration",
    },
    {
      source: "export default @x class D {}",
      outer: [],
      inner: ["@x"],
      type: "class_declaration",
    },
    {
      source: "@a static export @b async function f() {}",
      outer: ["@a"],
      inner: ["@b"],
      type: "async_function_declaration",
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const statement = root.firstNamedChild;
    const declaration = statement?.childForFieldName("declaration");
    assert.equal(statement?.type, "export_declaration", source);
    assert.equal(declaration?.type, type, source);
    for (const { node, expected } of [
      { node: statement, expected: outer },
      { node: declaration, expected: inner },
    ])
      assert.deepEqual(
        node?.namedChildren
          .filter((child) => child.type === "decorator")
          .map((child) => child.text),
        expected,
        source,
      );
  }
});

test("an export after repeated declare modifiers keeps its decorated declaration", () => {
  const parser = createParser();
  const source = "static declare declare export @x class D {}";
  const root = parser.parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.equal(root.namedChildCount, 1);
  let node = root.firstNamedChild;
  for (const type of [
    "ambient_declaration",
    "ambient_declaration",
    "export_declaration",
  ]) {
    assert.equal(node?.type, type);
    node = node?.childForFieldName("declaration");
  }
  assert.equal(node?.type, "class_declaration");
  assert.equal(node?.firstNamedChild?.text, "@x");
});

test("async before function on the same line starts a function expression also in a decorator", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "@async function f() {} class C {}",
        "class C { @async function() {} x }",
        "function f(@async function () {} x) {}",
        "@async\nfunction f() {}",
        "class C { @async\nfunction() {} }",
      ],
    },
    {
      valid: false,
      sources: ["@async function f() {}", "class C { @async function() {} }"],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("a decorator list requires a declaration and a valid modifier boundary", () => {
  const parser = createParser();
  for (const source of [
    "@x if (ok) {}",
    "@x f();",
    "public @x class D {}",
    "@x public\nclass D {}",
    "export declare @x class D {}",
    "@x default enum E {}",
    "export default @x class D {}.p;",
    "@x \\u0070ublic class D {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "@x export @y default @z class D {}",
    "@x export type {a} from 'm';",
    "@x export type * from 'm';",
    "export default (class D {}).p;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("the name of a declaration after a modifier can start on the next line", () => {
  const parser = createParser();
  for (const declaration of [
    "interface\nA {}",
    "namespace\nA {}",
    "module\n'a' {}",
    "type\nA = 1;",
  ])
    for (const { prefix, count } of [
      { prefix: "export", count: 1 },
      { prefix: "export declare", count: 1 },
      { prefix: "@x", count: 1 },
      { prefix: "@x export", count: 1 },
      { prefix: "@x declare", count: 1 },
    ]) {
      const source = `${prefix} ${declaration}`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      assert.equal(root.namedChildCount, count, source);
    }
  const root = parser.parse("interface\nA\n{}").rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root.namedChildren.map((node) => node.type),
    ["expression_statement", "expression_statement", "statement_block"],
  );
});

test("enum members suspend await and yield and restore the enclosing function", () => {
  const parser = createParser();
  for (const { source, outer } of [
    {
      source:
        "async function g(){ @d enum E { [await(k)] = await(v) } await(v); }",
      outer: "await_expression",
    },
    {
      source: "function* g(){ enum E { [yield(k)] = yield(v) } yield(v); }",
      outer: "yield_expression",
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType([
          "call_expression",
          "await_expression",
          "yield_expression",
        ])
        .map((node) => node.type),
      ["call_expression", "call_expression", outer],
      source,
    );
  }
});

test("parameter decorators inherit await from the enclosing scope and yield from the function", () => {
  const parser = createParser();
  for (const source of [
    "async function g(){ function f(@d(await) x) {} }",
    "function g(){ function* f(@d(yield => 0) x) {} }",
    "const f = (a, @d(await) x) => x;",
    "class C { *m(@d(await) x) {} }",
    "class C { set p(@d(await) x) {} }",
    "interface I { m(@d(await) x): void }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "function g(){ async function f(@d(await) x) {} }",
    "function* g(){ function f(@d(yield => 0) x) {} }",
    "type T = { m(@d(await) x): void };",
    "type F = (a, @d(await) x) => void;",
    "type F = <U>(@d(await) x) => U;",
    "type C = new (@d(await) x) => X;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("each decorator list restores the context for initializers and function bodies", () => {
  const parser = createParser();
  for (const { source, expected } of [
    {
      source:
        "async function g(){ function f(@d(await(v)) x = await(v)) { await(v); } await(v); }",
      expected: [
        "await_expression",
        "call_expression",
        "call_expression",
        "await_expression",
      ],
    },
    {
      source:
        "function g(){ async function f(@d(await(v)) x = await(v)) { await(v); } await(v); }",
      expected: [
        "call_expression",
        "await_expression",
        "await_expression",
        "call_expression",
      ],
    },
    {
      source:
        "function g() { async function* f(@d(await(v), yield(w)) x = await(v)) {} }",
      expected: ["call_expression", "yield_expression", "await_expression"],
    },
    {
      source:
        "class C { m(@a(await(1)) public export @b(await(2)) x = await(3)) {} }",
      expected: ["await_expression", "await_expression", "call_expression"],
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const expressions = root.descendantsOfType([
      "call_expression",
      "await_expression",
      "yield_expression",
    ]);
    assert.deepEqual(
      expressions
        .filter((node) => /^(await|yield)\(/.test(node.text))
        .map((node) => node.type),
      expected,
      source,
    );
  }
});

test("import and namespace names exclude await and yield where they are operators", () => {
  const parser = createParser();
  for (const { word, reserving } of [
    { word: "await", reserving: "async function f()" },
    { word: "await", reserving: "class C { static" },
    { word: "yield", reserving: "function* f()" },
  ]) {
    const end = reserving.startsWith("class") ? "} }" : "}";
    for (const statement of [
      `import ${word} from "m";`,
      `import type ${word} from "m";`,
      `import * as ${word} from "m";`,
      `import { ${word} } from "m";`,
      `import { a as ${word} } from "m";`,
      `import ${word} = a;`,
      `import a = ${word}.b;`,
      `import a = b.${word};`,
      `export as namespace ${word};`,
    ]) {
      const source = `${reserving} { ${statement} ${end}`;
      assert.equal(parser.parse(source).rootNode.hasError, true, source);
      for (const valid of [statement, `function f() { ${statement} }`])
        assert.equal(parser.parse(valid).rootNode.hasError, false, valid);
    }
    const renamed = `import { ${word} as a } from "m";`;
    for (const source of [renamed, `${reserving} { ${renamed} ${end}`])
      assert.equal(parser.parse(source).rootNode.hasError, false, source);
  }
  for (const { source, type, text } of [
    {
      source: "async function f() { import await a; }",
      type: "await_expression",
      text: "await a",
    },
    {
      source: "async function f() { import defer await a; }",
      type: "await_expression",
      text: "await a",
    },
    {
      source: "function* f() { import source yield; }",
      type: "yield_expression",
      text: "yield",
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root
        .descendantsOfType("import_declaration")[0]
        ?.childForFieldName("source")?.type,
      type,
      source,
    );
    assert.equal(root.descendantsOfType(type)[0]?.text, text, source);
  }
});

test("exports read await as an operator and restore the enclosing function", () => {
  const parser = createParser();
  for (const statement of [
    "export default await(v);",
    "export = await(v);",
    "export * from await(v);",
    "export * from a, await(v);",
    'export {} from "m" with { a: await(v) };',
    "export function g(@d(await(v)) x) {}",
  ])
    for (const [start, end] of [
      ["", ""],
      ["function f() { ", " await(w); }"],
      ["function* f() { ", " await(w); yield(w); }"],
      ["namespace N { ", " await(w); }"],
    ]) {
      const source = start + statement + end;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      assert.deepEqual(
        root.descendantsOfType("await_expression").map((node) => node.text),
        ["await(v)"],
        source,
      );
      assert.deepEqual(
        root.descendantsOfType("yield_expression").map((node) => node.text),
        end.includes("yield") ? ["yield(w)"] : [],
        source,
      );
    }
  for (const source of ["export default {await};", "export = (await) => 1;"])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("parameter decorators in a module read await as an operator except in an ambient class", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "function f(@d(await(v)) x) {}",
        "declare class C { m(@d(await) x): void; }",
        "declare class C { constructor(@d({await}) x); [await]: T }",
        "declare interface I { m(@d(await(v)) x): void; }",
      ],
    },
    {
      valid: false,
      sources: [
        "function f(@d({await}) x) {}",
        "class C { m(@d(await) x) {} }",
        "export declare class C { m(@d(await) x): void; }",
        "declare interface I { m(@d(await) x): void; }",
        String.raw`function f(@d(\u0061wait) x) {}`,
        String.raw`class C { @d(\u0061wait) m() {} }`,
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("a fractional number can name the member after a decorator", () => {
  const parser = createParser();
  for (const decorator of ["@x", "@x!", "@x.y()", "@{}"]) {
    const source = `class C { ${decorator} .5() {} }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("method_definition")[0]?.childForFieldName("name")
        ?.text,
      ".5",
      source,
    );
  }
  for (const source of ["class C { @x .y }", "class C { @x ?.5 }"])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("super alone is a decorator only before an opening bracket", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "class C { @super[k] = 1 }",
        "class C { @super\n[k]() {} }",
        "class C { @super[]: T }",
        "function f(@super [x]) {}",
        "class C { @super.a x }",
      ],
    },
    {
      valid: false,
      sources: [
        "class C { @super x }",
        "class C { @super @d [k] }",
        "@super class C {}",
        "@super[k] class C {}",
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("a decorator cannot begin the parameters of a function type without type parameters", () => {
  const parser = createParser();
  for (const source of [
    "type F = (@d x) => void;",
    "type F = (export @d x) => void;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "function f(@d x) {}",
    "(@d x) => 1;",
    "async (/* gap */ @d x) => 1;",
    "<T>(@d x) => 1;",
    "type F = (a, @d x) => void;",
    "type F = <T>(@d x) => void;",
    "type F = new (@d x) => T;",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("decorated_parameter")[0]?.text,
      "@d x",
      source,
    );
  }
});

test("satisfies after a modifier names a parameter only if an arrow follows", () => {
  const parser = createParser();
  for (const source of [
    "(public satisfies T);",
    "async (readonly satisfies T);",
    "(async satisfies T);",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const nodes = root.descendantsOfType("satisfies_expression");
    assert.equal(nodes.length, 1, source);
  }
  for (const source of [
    "(public satisfies) => 1;",
    "async (readonly satisfies: T) => 1;",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const property = root.descendantsOfType("parameter_property")[0];
    assert.equal(property?.childForFieldName("name")?.text, "satisfies");
  }
});

test("keyword names in constructors, declarations and index signatures use their syntactic context", () => {
  const parser = createParser();
  for (const { source, hasError } of [
    { source: "new await();", hasError: true },
    { source: "new (await(v));", hasError: false },
    { source: "type await = T;", hasError: true },
    { source: "type X = await;", hasError: false },
    {
      source: "function f(){ type await = T; new await as T; }",
      hasError: false,
    },
    { source: "function* f(){ new yield(); }", hasError: true },
    { source: "function* f(){ type yield = T; }", hasError: true },
    { source: "function* f(){ f<yield[]>(x); }", hasError: true },
    { source: "function* f(){ f<yield>(x); }", hasError: true },
    { source: "interface I { [await: string]: T }", hasError: false },
    { source: "interface I { [this, x]: T }", hasError: false },
    { source: "interface I { [async (x) => y]: T }", hasError: false },
    { source: "interface I { [async x => y]: T }", hasError: true },
    { source: "interface I { [public as x]: T }", hasError: true },
    {
      source: "async function f(){ interface I { [await: string]: T } }",
      hasError: true,
    },
    {
      source: "function* f(){ class C { [yield: string]: T } }",
      hasError: true,
    },
    {
      source: String.raw`async function f(){ type X = F<\u0061wait>; }`,
      hasError: false,
    },
    { source: "async function f(x = await) {}", hasError: true },
    {
      source: "async function f(){ type G = (x = await) => T; }",
      hasError: false,
    },
    {
      source: "function f(){ const g = async (x = await) => x; }",
      hasError: true,
    },
  ])
    assert.equal(parser.parse(source).rootNode.hasError, hasError, source);
});

test("methods and nested arrows own the context of their default expressions", () => {
  const source = `async function outer() {
    const o = { [await(key)]({x = await(a)}) {}, *g(x = yield(b)) {} };
    const f = (x = async (y = await(c)) => y, z = await(d)) => x;
    const value = (x = await(e));
    async(x = await(f));
  }`;
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  for (const [type, expected] of [
    ["await_expression", ["await(key)", "await(c)", "await(e)", "await(f)"]],
    ["yield_expression", ["yield(b)"]],
  ])
    assert.deepEqual(
      root.descendantsOfType(type).map((node) => node.text),
      expected,
    );
  assert.deepEqual(
    root
      .descendantsOfType("call_expression")
      .filter((node) => node.childForFieldName("function")?.text === "await")
      .map((node) => node.text),
    ["await(a)", "await(d)"],
  );
});

test("a type reads await and yield as names in every enclosing function", () => {
  const parser = createParser();
  for (const name of ["await", "yield"])
    for (const type of [
      `([a = ${name}]) => T`,
      `({a = ${name}}) => T`,
      `<T extends -${name}>() => T`,
      `{ [K in T]: U; [${name}]: T }`,
      `{ [K in T]; m(): ${name} is T }`,
      `import("m", { with: { a: ${name} } })`,
    ])
      for (const statement of [
        `let x: ${type};`,
        `f<${type}>(x);`,
        `x = (a): ${type} => b;`,
      ])
        for (const source of [
          statement,
          `async function g() { ${statement} }`,
          `function* g() { ${statement} }`,
        ]) {
          const root = parser.parse(source).rootNode;
          assert.equal(root.hasError, false, source);
          assert.deepEqual(
            root.descendantsOfType(["await_expression", "yield_expression"]),
            [],
            source,
          );
        }
});

test("a computed name reads a bare await as a name only outside the await context", () => {
  const parser = createParser();
  for (const source of [
    "function f() { class C { [await] = await; } }",
    "namespace N { interface I { [await]: T } }",
    "declare class C { [await]: T }",
    "declare interface I { [await]: T }",
    "declare let { [await]: a }: T;",
    "export declare interface I { [await]: T }",
    "export declare let { [await]: a }: T;",
    "declare class C extends f(class {}) { m() { class D {} } [await]: T }",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const name = root.descendantsOfType("computed_property_name")[0];
    assert.equal(name.namedChild(0)?.type, "identifier", source);
  }
  for (const source of [
    "class C { [await] = x; }",
    "interface I { [await]: T }",
    "({ [await]: x });",
    "let { [await]: a } = b;",
    "export declare class C { [await]: T }",
    "declare export class C { [await]: T }",
    "async function f() { declare class C { [await]: T } }",
    "declare class C { [await]: T } class D { [await]: T }",
    "declare let { [await]: a }: T; let { [await]: b } = c;",
    "async function f() { class C { [await] = x; } }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("an ambient interface or variable reads await as an operator only in front of an operand", () => {
  const parser = createParser();
  for (const [name, type] of [
    ["await", "identifier"],
    ["await.x", "member_expression"],
    ["await!", "non_null_expression"],
    ["await++", "update_expression"],
    ["await<T>", "instantiation_expression"],
    ["aw\\u0061it(k)", "call_expression"],
    ["yield(k)", "call_expression"],
    ["await()", "call_expression"],
    ["await<T>()", "call_expression"],
    ["await\nin k", "binary_expression"],
    ["await! instanceof k", "binary_expression"],
    ["await++ + k", "binary_expression"],
    ["await < f(a) > k", "binary_expression"],
    ["await < a, b > k", "sequence_expression"],
    ["await(k)", "await_expression"],
    ["await --k", "await_expression"],
    ["await - -k", "await_expression"],
    ["await !k", "await_expression"],
    ["await <T>k", "await_expression"],
    ["await <{ [a / b]: T }>k", "await_expression"],
    ["await <{ [a > b]: T }>k", "await_expression"],
    ["await /k/g", "await_expression"],
  ]) {
    for (const source of [
      `declare let { [${name}]: a }: T;`,
      `declare interface I { [${name}]: T }`,
    ]) {
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const computed = root.descendantsOfType("computed_property_name")[0];
      assert.equal(computed.namedChild(0)?.type, type, source);
    }
  }
});

test("a constraint begins with the operator await in an ambient declaration other than a class", () => {
  const parser = createParser();
  for (const { operand, type } of [
    { operand: " a", type: "await_expression" },
    { operand: "(a)", type: "await_expression" },
    { operand: "[]", type: "await_expression" },
    { operand: "", type: "type_identifier" },
    { operand: ".a", type: "nested_type_identifier" },
  ])
    for (const [head, tail] of [
      ["declare interface I<T extends await", "> {}"],
      ["declare interface I { m<T extends await", ">(): U }"],
      ["declare let x = class<T extends await", "> {};"],
      ["declare let x = <T extends await", ">() => 1;"],
    ]) {
      const source = head + operand + tail;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const parameter = root.descendantsOfType("type_parameter")[0];
      assert.equal(
        parameter.childForFieldName("constraint")?.type,
        type,
        source,
      );
    }
  for (const { source, hasError } of [
    { source: "declare class C<T extends await[]> {}", hasError: false },
    { source: "declare class C<T extends await a> {}", hasError: true },
    {
      source: "declare let x = function () { class C<T extends await a> {} };",
      hasError: true,
    },
  ])
    assert.equal(parser.parse(source).rootNode.hasError, hasError, source);
});

test("an ambient variable finds an operand of await behind up to 16 type assertions", () => {
  const parser = createParser();
  for (const { count, operators } of [
    { count: 16, operators: 1 },
    { count: 17, operators: 0 },
  ]) {
    const source = `declare let x = await ${"<T>".repeat(count)}a;`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false);
    assert.equal(root.descendantsOfType("await_expression").length, operators);
  }
});

test("type arguments can begin with await in an ambient declaration but not after it", () => {
  const parser = createParser();
  for (const declaration of [
    "declare class C extends f<await[]>(x) {}",
    "declare class C { [f<await[]>(x)]: T }",
    "declare interface I { [f<await[]>(x)]: T }",
    "declare let { [f<await[]>(x)]: a }: T;",
  ]) {
    const root = parser.parse(`${declaration} f<await[]>(x);`).rootNode;
    assert.equal(root.hasError, false, declaration);
    assert.deepEqual(
      root
        .descendantsOfType("call_expression")
        .map((node) => node.childForFieldName("type_arguments")?.text),
      ["<await[]>"],
      declaration,
    );
    assert.equal(
      root.lastNamedChild?.childForFieldName("expression")?.type,
      "binary_expression",
      declaration,
    );
  }
});

test("await with an operand is a call only in the ordinary contexts of a module", () => {
  const parser = createParser();
  for (const { source, types } of [
    {
      source: "class C extends (await(a)) { [await(b)] = await(c); }",
      types: ["await_expression", "await_expression", "call_expression"],
    },
    {
      source: "declare class C extends await(a) { [await(b)]: T } await(c);",
      types: ["call_expression", "call_expression", "await_expression"],
    },
    {
      source: "export declare class C extends (await(a)) { [await(b)]: T }",
      types: ["await_expression", "await_expression"],
    },
    {
      source: "declare interface I { [await(a)]: T }\nawait(b)",
      types: ["await_expression", "await_expression"],
    },
    {
      source: "declare let { a = await(b) }: T, c = await(d);",
      types: ["await_expression", "await_expression"],
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType(["await_expression", "call_expression"])
        .map((node) => node.type),
      types,
      source,
    );
  }
});

test("computed names and statements after a field recover the enclosing async generator context", () => {
  const source = `async function* f() {
    class C {
      [await(k)] = await(v);
      static [yield(k)] = yield(v)
      next = async () => await(w);
      text = await "s";
      fraction = yield .5;
    }
    await(x);
    yield(y);
  }`;
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  for (const [type, expected] of [
    ["await_expression", ["await(k)", "await(w)", 'await "s"', "await(x)"]],
    ["yield_expression", ["yield(k)", "yield .5", "yield(y)"]],
    ["call_expression", ["await(v)", "yield(v)"]],
  ])
    assert.deepEqual(
      root.descendantsOfType(type).map((node) => node.text),
      expected,
    );
});

test("class constructor names select a signature and preserve the spelling of its name", () => {
  const parser = createParser();
  for (const name of [
    "constructor",
    '"constructor"',
    String.raw`'constr\u0075ctor'`,
    String.raw`"\x63onstructor"`,
  ]) {
    const source = `class C { async static ${name} /* gap */ () { await; } }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const method = root.descendantsOfType("method_definition")[0];
    const key = method.childForFieldName("name");
    const start = source.indexOf(name);
    assert.deepEqual(
      [key?.type, key?.text, key?.startIndex, key?.endIndex],
      [
        name === "constructor" ? "identifier" : "string",
        name,
        start,
        start + name.length,
      ],
    );
    assert.equal(method.childForFieldName("parameters")?.text, "()");
  }
  for (const { source, hasError } of [
    {
      source: 'class C { async ["constructor"]() { await; } }',
      hasError: true,
    },
    { source: "class C { constructor?() {} }", hasError: true },
    { source: "class C { constructor; }", hasError: true },
    { source: "class C { constructorName = 1; }", hasError: false },
    { source: "interface I { constructor: number }", hasError: false },
    { source: "const o = { constructor: 1 };", hasError: false },
  ])
    assert.equal(parser.parse(source).rootNode.hasError, hasError, source);
});

test("after a static modifier, static can name a member or introduce a block", () => {
  const parser = createParser();
  const root = parser.parse(
    "class C { static static; static static() {} static static {} }",
  ).rootNode;
  assert.equal(root.hasError, false);
  const body = root.firstNamedChild?.childForFieldName("body");
  assert.ok(body);
  const [field, method, block] = body.namedChildren;
  assert.equal(field.type, "class_field");
  assert.equal(field.childForFieldName("name")?.text, "static");
  assert.equal(method.type, "static_method");
  assert.equal(
    method.firstNamedChild?.childForFieldName("name")?.text,
    "static",
  );
  assert.equal(block.type, "class_static_block");
  assert.deepEqual(
    block.children.map((child) => child.type),
    ["static", "static", "statement_block"],
  );
  for (const source of [
    "class C { static static x; }",
    "class C { static\nstatic x; }",
    "class C { static public static #x; }",
    "class C { static static m() {} }",
    "class C { async static static m() {} }",
    "class C { static async static get x() {} }",
    "class C { static static [x: string]: T; }",
    "class C { static static static {} }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("an exported ambient method keeps async as both a modifier and a name", () => {
  const root = createParser().parse(
    "export declare class C { static async async<T>(x: T): Promise<T>; }",
  ).rootNode;
  assert.equal(root.hasError, false);
  const exported = root.firstNamedChild;
  const ambient = exported?.childForFieldName("declaration");
  const cls = ambient?.childForFieldName("declaration");
  assert.equal(exported?.type, "export_declaration");
  assert.equal(ambient?.type, "ambient_declaration");
  assert.equal(cls?.type, "class_declaration");
  const member = cls?.childForFieldName("body")?.firstNamedChild;
  assert.equal(member?.type, "static_method");
  const method = member?.firstNamedChild;
  assert.equal(method?.type, "method_definition");
  assert.equal(method?.firstChild?.type, "async");
  assert.equal(method?.childForFieldName("name")?.type, "identifier");
  assert.equal(method?.childForFieldName("name")?.text, "async");
  assert.equal(method?.childForFieldName("type_parameters")?.text, "<T>");
  assert.equal(method?.childForFieldName("parameters")?.text, "(x: T)");
  assert.equal(method?.childForFieldName("return_type")?.text, ": Promise<T>");
  assert.equal(method?.childForFieldName("body"), null);
});

test("reserved words are property identifiers in expressions and type queries", () => {
  const parser = createParser();
  for (const source of [
    "a?.break.default;",
    "type T = typeof a.break.default;",
    'type T = typeof import("m").break.default;',
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const properties = root
      .descendantsOfType("member_expression")
      .map((node) => {
        const name = node.childForFieldName("property");
        return [name?.type, name?.text];
      });
    assert.deepEqual(
      properties,
      [
        ["identifier", "default"],
        ["identifier", "break"],
      ],
      source,
    );
  }
});

test("a class index signature owns its decorators and modifiers", () => {
  const root = createParser().parse(
    "class C { @d static async [p: string]: T; }",
  ).rootNode;
  assert.equal(root.hasError, false);
  const signature = root.descendantsOfType("index_signature")[0];
  assert.deepEqual(
    signature.children.slice(0, 3).map((child) => child.type),
    ["decorator", "static", "async"],
  );
  assert.equal(signature.childForFieldName("parameter")?.text, "p: string");
});

test("static modifies a class or type member once and export only a name that it can modify", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "type T = { static static: U };",
        "interface I { readonly readonly x: U }",
        "class C { public public x }",
      ],
    },
    {
      valid: false,
      sources: [
        "class C { static static readonly x }",
        "type T = { static static readonly x: U };",
        "class C { export *x() {} }",
        "class C { export default }",
        "class C { export as x }",
        "class C { export type.x }",
        "interface I { export default: U }",
        "interface I { export as: U }",
        "interface I { export type x: U }",
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("a second static before a line break names a type member", () => {
  const parser = createParser();
  for (const { source, names } of [
    { source: "type T = { static\nx: U };", names: ["x"] },
    { source: "type T = { static\nstatic\nx: U };", names: ["static", "x"] },
    {
      source: "type T = { readonly static static\nreadonly x: U };",
      names: ["static", "x"],
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType("property_signature")
        .map((node) => node.childForFieldName("name")?.text),
      names,
      source,
    );
  }
});

test("yield takes its operand in a literal that can also be a pattern", () => {
  const parser = createParser();
  for (const { source, operands } of [
    {
      source: "function* g() { x = [yield a, ...yield* b]; }",
      operands: ["a", "b"],
    },
    {
      source: "function* g() { x = { k: yield a, ...yield /b/g }; }",
      operands: ["a", "/b/g"],
    },
    { source: "[x!, yield a] = z;", operands: ["a"] },
    { source: "for ({ k: yield a } of z);", operands: ["a"] },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType("yield_expression")
        .map((node) => node.childForFieldName("argument")?.text),
      operands,
      source,
    );
  }
});

test("export and default of a class member take a decorator list on the same or the next line", () => {
  const parser = createParser();
  for (const member of [
    "export @a x;",
    "default @a x;",
    "export\n@a x = 1",
    "async export @a x() {}",
    "@a export @b default @c [x]: T",
  ]) {
    const source = `class C { ${member} }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const members = root.descendantsOfType("class_body")[0].namedChildren;
    assert.equal(members.length, 1, source);
    assert.ok(members[0].childForFieldName("name")?.text.includes("x"), source);
  }
  for (const source of [
    "class C { export @a }",
    "class C { readonly @a x }",
    "class C { async @a x() {} }",
    "interface I { export @a x: T }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("only a mark after the field name declare lets a member follow on the same line", () => {
  const parser = createParser();
  for (const [members, names] of [
    ["declare! x", ["declare", "x"]],
    ["declare? *x() {}", ["declare", "x"]],
    ["declare\n? x", ["declare", "x"]],
    [String.raw`d\u0065clare! x`, [String.raw`d\u0065clare`, "x"]],
    ["declare?: T", ["declare"]],
    ["declare x!", ["x"]],
  ]) {
    const source = `class C { ${members} }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType("class_body")[0]
        .namedChildren.map((member) => member.childForFieldName("name")?.text),
      names,
      source,
    );
  }
  for (const source of [
    "class C { readonly? x }",
    "class C { declare?: T x }",
    "class C { declare! = 1 x }",
    "class C { declare\n! x }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("object members take the modifiers of type members and one mark after the name", () => {
  const parser = createParser();
  for (const { valid, members } of [
    {
      valid: true,
      members: [
        "public a",
        "static readonly static a: 1",
        "static\na: 1",
        "async a: 1",
        "const enum: 1",
        "export\n@d a: 1",
        "default @d a() {}",
        "a?",
        "a!: 1",
        '"a"?: 1',
        "a?() {}",
        "get a() {}",
        "public",
        "public: 1",
      ],
    },
    {
      valid: false,
      members: [
        '"a"?',
        'public "a"',
        "public\na: 1",
        "const a: 1",
        "public @d a: 1",
        "export *a() {}",
        "a!= 1",
        "a?!: 1",
        "a()",
        "a();, b",
        "get a();",
        "get a?() {}",
      ],
    },
  ])
    for (const member of members) {
      const source = `({ ${member} });`;
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
    }
});

test("async among the modifiers of an object method makes its body asynchronous", () => {
  const parser = createParser();
  for (const [modifiers, asynchronous] of [
    ["", false],
    ["public static", false],
    ["async", true],
    ["async public", true],
    ["static async", true],
    ["async static async readonly", true],
  ]) {
    const source = `({ ${modifiers} a() { await(b); } });`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("await_expression").length,
      asynchronous ? 1 : 0,
      source,
    );
  }
});

test("default modifies a member only before a word that begins a declaration", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "class C { default class }",
        "class C { export default class }",
        "class C { default interface }",
        "class C { default function() {} }",
        "class C { default abstract class }",
        "interface I { default\nclass: U }",
        "interface I { default async function(): U }",
        "f<{ default class: T }>(x);",
      ],
    },
    {
      valid: false,
      sources: [
        "class C { default x }",
        "class C { export default class class }",
        "class C { default static class }",
        "interface I { default x: U }",
        "f<{ default x: T }>(x);",
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("an initializer or an accessor body of a type member needs a name that the compiler recovers from", () => {
  const parser = createParser();
  for (const { source, type, field } of [
    {
      source: "interface I { a: T = 1 }",
      type: "property_signature",
      field: "value",
    },
    {
      source: "interface I { a? = 1 }",
      type: "property_signature",
      field: "value",
    },
    {
      source: "interface I { [a] = 1 }",
      type: "property_signature",
      field: "value",
    },
    {
      source: "interface I { get = 1 }",
      type: "property_signature",
      field: "value",
    },
    {
      source: "interface I { s\\u0065t\n= 1 }",
      type: "property_signature",
      field: "value",
    },
    {
      source: "type T = { a: U = 1 };",
      type: "property_signature",
      field: "value",
    },
    {
      source: "f<{ a: b = c }>(x);",
      type: "property_signature",
      field: "value",
    },
    {
      source: "interface I { get a() {} b: T }",
      type: "method_signature",
      field: "body",
    },
    {
      source: "interface I { readonly get\na() {} b: T }",
      type: "method_signature",
      field: "body",
    },
    {
      source: "interface I { set a(b) {} }",
      type: "method_signature",
      field: "body",
    },
    {
      source: "type T = { get a() {} };",
      type: "method_signature",
      field: "body",
    },
    {
      source: "f<{ get a() {} }>(x);",
      type: "method_signature",
      field: "body",
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.ok(
      root.descendantsOfType(type)[0]?.childForFieldName(field),
      source,
    );
  }
  for (const source of [
    "interface I { a = 1 }",
    'interface I { "a" = 1 }',
    "interface I { new = 1 }",
    "interface I { readonly a = 1 }",
    "interface I { a(): T = 1 }",
    "interface I { [k: string]: T = 1 }",
    "interface I { a() {} }",
    "interface I { get a() {}; }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a type member takes an initializer on the next line only after a name", () => {
  const parser = createParser();
  for (const [member, name] of [
    ["a\n= 1", "a"],
    ['"a"\n= 1', '"a"'],
    ["readonly a\n= 1", "a"],
    ["readonly\n= 1", "readonly"],
  ]) {
    const source = `interface I { ${member} }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const properties = root.descendantsOfType("property_signature");
    assert.equal(properties.length, 1, source);
    assert.equal(properties[0].childForFieldName("name")?.text, name, source);
    assert.equal(properties[0].childForFieldName("value")?.text, "1", source);
  }
  for (const member of ["[k: T]\n= 1", "a()\n= 1"]) {
    const source = `interface I { ${member} }`;
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
});

test("const modifies a type member only before enum, also across a line break", () => {
  const parser = createParser();
  for (const [members, names] of [
    ["const enum", ["enum"]],
    ["const\nenum: T", ["enum"]],
    ["readonly const enum", ["enum"]],
    ["const\nx", ["const", "x"]],
    ["const\nenumerate", ["const", "enumerate"]],
  ]) {
    for (const source of [
      `interface I { ${members} }`,
      `f<{ ${members} }>(x);`,
    ]) {
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      assert.deepEqual(
        root
          .descendantsOfType("property_signature")
          .map((property) => property.childForFieldName("name")?.text),
        names,
        source,
      );
    }
  }
  for (const member of ["const x", "const enum enum"]) {
    const source = `interface I { ${member} }`;
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
});

test("an initializer uses the enclosing function's await and yield in an interface but not in a type literal", () => {
  const parser = createParser();
  for (const { source, type } of [
    {
      source: "function* f() { interface I { a: T = yield } }",
      type: "yield_expression",
    },
    {
      source: "async function f() { interface I { a: T = await x } }",
      type: "await_expression",
    },
    {
      source: "function* f() { type T = { a: U = yield }; }",
      type: "identifier",
    },
    {
      source: "async function f() { type T = { a: U = await }; }",
      type: "identifier",
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root
        .descendantsOfType("property_signature")[0]
        ?.childForFieldName("value")?.type,
      type,
      source,
    );
  }
});

test("a type member owns its readonly modifier up to the end of the keyword", () => {
  const parser = createParser();
  const root = parser.parse(
    "type I = { readonly /* note */ b<T>(): T }",
  ).rootNode;
  assert.equal(root.hasError, false);
  const method = root.descendantsOfType("method_signature")[0];
  const modifier = method.firstChild;
  assert.ok(modifier);
  assert.deepEqual(
    [
      modifier.type,
      modifier.text,
      modifier.startIndex,
      modifier.endIndex,
      modifier.isNamed,
    ],
    ["readonly", "readonly", 11, 19, false],
  );
  assert.equal(method.childForFieldName("name")?.text, "b");
  const accessor = parser.parse(
    "interface I { readonly get\nb(): T }",
  ).rootNode;
  assert.equal(accessor.hasError, false);
  const getter = accessor.descendantsOfType("method_signature")[0];
  assert.deepEqual(
    getter.children.slice(0, 3).map((node) => node.text),
    ["readonly", "get", "b"],
  );
});

test("a modifier name on the line before an accessor names a property", () => {
  const parser = createParser();
  for (const members of [
    ["readonly get b(): T"],
    ["public\n", "get b(): T"],
    ["readonly /*\n*/", "set b(x: T)"],
    ["readonly public\n", "set b(x: T)"],
    ["readonly\u2028", "get [key](): T"],
    ["\\u0072eadonly\n", "get b(): T"],
    ["readonly\n", "get\nb(): T"],
    ["readonly\n", "get = 1"],
  ]) {
    const source = `interface I { ${members.join("")} }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const nodes = root.descendantsOfType([
      "property_signature",
      "method_signature",
    ]);
    assert.deepEqual(
      nodes.map((node) => node.startIndex),
      members.map((member) => source.indexOf(member)),
      source,
    );
  }
});

test("a private name can follow every link of an optional chain", () => {
  const parser = createParser();
  for (const source of [
    "x?.#p;",
    "x?.a.#p;",
    "x?.[key].#p;",
    "x?.().#p;",
    "x?.a!.#p;",
    "x?.a<T>().#p;",
    "x?.`t`.#p;",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const member = root.firstNamedChild?.childForFieldName("expression");
    assert.equal(member?.type, "member_expression", source);
    assert.equal(
      member?.childForFieldName("property")?.type,
      "private_identifier",
      source,
    );
  }
});

test("private access before or outside an optional chain keeps its property field", () => {
  const parser = createParser();
  for (const [source, object] of [
    ["x.#p?.()", "x"],
    ["(x?.a).#p", "(x?.a)"],
    ["x?.f(y.#p)", "y"],
    ["x?.[y.#p]", "y"],
    ["x?.a!`t`.#p", "x?.a!`t`"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const property = root.descendantsOfType("private_identifier")[0];
    const member = property.parent;
    assert.equal(member?.type, "member_expression", source);
    assert.equal(member?.childForFieldName("object")?.text, object, source);
    assert.equal(member?.childForFieldName("property")?.text, "#p", source);
  }
});

test("a line break before or after a dot leaves the name in the property access", () => {
  const parser = createParser();
  for (const [source, property] of [
    ["x = a\n.b in c;", "b"],
    ["x = a.\nb in c;", "b"],
    ["x = a.\n#b as T;", "#b"],
    ["x = a.\nif instanceof C;", "if"],
    ["x = a?.\nb satisfies T;", "b"],
    ["x = a?.\n[b] in c;", "b"],
    ["for (using.\nx of y);", "x"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const member = root.descendantsOfType("member_expression")[0];
    assert.equal(member.childForFieldName("property")?.text, property, source);
  }
});

test("an operator that binds tighter than the one inside an assertion ends the assertion", () => {
  const parser = createParser();
  for (const source of [
    "a < b as c + d;",
    "a + b as c * d;",
    "a == b as c < d;",
    "for (v = a < b as T + c;;);",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const { source, left } of [
    { source: "x && y < z as T + w;", left: "x && y < z as T" },
    { source: "x == y * z as T ** w;", left: "x == y * z as T" },
    { source: "a + b as T - c;", left: "a + b as T" },
    { source: "for (x && y < z as T + w;;);", left: "x && y < z as T" },
    { source: "x && y < z as T == w;", left: "x" },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("binary_expression")[0]?.childForFieldName("left")
        ?.text,
      left,
      source,
    );
  }
  const statements = parser.parse("v = a < b as T\n+ c;").rootNode;
  assert.equal(statements.hasError, false);
  assert.equal(statements.namedChildCount, 2);
});

test("a question mark after an assertion belongs to the type or the conditional expression", () => {
  const parser = createParser();
  for (const [source, owner, text] of [
    ["x as T?;", "optional_type", "T?"],
    ["x as T? - y;", "optional_type", "T?"],
    ["for (var x: T? in y);", "optional_type", "T?"],
    ["x as T ? -1 : z;", "conditional_expression", "x as T ? -1 : z"],
    ["x as T?.2 : z;", "conditional_expression", "x as T?.2 : z"],
    [
      "x satisfies T\n? y : z;",
      "conditional_expression",
      "x satisfies T\n? y : z",
    ],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.descendantsOfType(owner)[0];
    assert.equal(node.text, text, source);
    assert.ok(
      node.children.some((child) => child.type === "?" && child.text === "?"),
      source,
    );
  }
});

test("an asserted target takes a postfix operator only on the line of its operand", () => {
  const parser = createParser();
  for (const [operand, assertion] of [
    ["[a, -b", " as T] = x;"],
    ["({ a, b: c + d", " satisfies T } = x);"],
    ["for (void a", " as T of b);"],
  ])
    for (const operator of ["++", "--"])
      for (const { gap, hasError } of [
        { gap: "", hasError: false },
        { gap: "\n", hasError: true },
        { gap: "/*\n*/", hasError: true },
      ]) {
        const source = `${operand}${gap}${operator}${assertion}`;
        assert.equal(parser.parse(source).rootNode.hasError, hasError, source);
      }
});

test("only an update expression can be the base of a power through assertions", () => {
  const parser = createParser();
  for (const source of [
    "a as T ** b;",
    "a++ satisfies T ** b;",
    "a ** (b as T) ** c;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
  for (const source of [
    "-a as T ** b;",
    "<T>a as T ** b;",
    "a + b as T ** c;",
    "a ** b as T ** c;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("new takes a meta property but an import call only inside parentheses", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "new import.meta.X();",
        "new import.meta();",
        'new (import("m"))();',
        "new new.target();",
        "new super.x();",
      ],
    },
    { valid: false, sources: ['new import("m");', 'new import<T>("m");'] },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("a meta property holds defer as its phase in every position", () => {
  const parser = createParser();
  for (const source of [
    "import.defer;",
    "import.defer.x();",
    "new import.defer;",
    'new import.defer("m");',
    "new import.defer.x();",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const meta = root.descendantsOfType("meta_property")[0];
    assert.equal(meta?.childForFieldName("phase")?.type, "defer", source);
    assert.equal(meta?.childForFieldName("property"), null, source);
  }
});

test("meta properties and the first qualifier of an import type allow a following keyword", () => {
  const parser = createParser();
  for (const source of [
    "import.\nmeta in c;",
    "new.\ntarget in c;",
    'type T = import("m").\nx extends U ? X : Y;',
    'type T = typeof import("m").\nx extends U ? X : Y;',
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("implements names a class expression unless a word follows", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "x = class implements {};",
        "x = class implements<T> {};",
        "x = class implements a {};",
        "x = class implements this {};",
        "x = class a implements 1 {};",
        "class C extends implements /a/ {}",
      ],
    },
    {
      valid: false,
      sources: [
        "x = class implements 1 {};",
        "x = class implements (a) {};",
        "x = class implements /a/ {};",
        "export default class implements `a` {}",
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("a double less-than sign opens heritage type arguments only on the evidence that an expression needs", () => {
  const parser = createParser();
  for (const source of [
    "class C extends f<<T>() => void> {}",
    "interface I extends J<<T>() => void> {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "class C extends f<<T>() => void>\n{}",
    "class C extends f<<T>() => void>(x) {}",
    "class C extends f< <T>() => void> {}",
    "interface I extends J<<T>() => void>, K {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("import takes type arguments in heritage clauses and expressions", () => {
  const parser = createParser();
  for (const [source, owner, field] of [
    [
      "class C implements import<T> {}",
      "instantiation_expression",
      "expression",
    ],
    [
      "interface I extends import<T> {}",
      "instantiation_expression",
      "expression",
    ],
    ["class C extends import<T> {}", "class_declaration", "heritage"],
    ["const x = import<T>;", "instantiation_expression", "expression"],
    ["import<T>`tag`;", "tagged_template", "tag"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.descendantsOfType(owner)[0];
    const keyword = node.childForFieldName(field);
    assert.equal(keyword?.type, "import", source);
    assert.equal(keyword?.isNamed, false, source);
    assert.equal(node.childForFieldName("type_arguments")?.text, "<T>", source);
  }
});

test("import distinguishes a typed call from a comparison at a single less-than sign", () => {
  const parser = createParser();
  for (const source of [
    "import /* gap */ <T>(s, opts);",
    "for (import<T>(s, opts);;);",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const call = root.descendantsOfType("import_call")[0];
    assert.equal(call.firstChild?.text, "import");
    assert.equal(call.childForFieldName("type_arguments")?.text, "<T>");
    assert.equal(call.childForFieldName("source")?.text, "s");
    assert.equal(call.childForFieldName("options")?.text, "opts");
  }
  const comparison = parser.parse("import<T> + x;").rootNode;
  assert.equal(comparison.hasError, false);
  const outer = comparison.firstNamedChild?.childForFieldName("expression");
  assert.equal(outer?.childForFieldName("operator")?.text, ">");
  const inner = outer?.childForFieldName("left");
  assert.equal(inner?.childForFieldName("operator")?.text, "<");
  assert.equal(inner?.childForFieldName("left")?.type, "import");
  for (const source of [
    "import;",
    "import <= x;",
    "import << x;",
    "new import<T>(x);",
    "type T = import<U>;",
    String.raw`imp\u006frt<T>;`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a quoted module specifier ends at its closing quote", () => {
  const parser = createParser();
  for (const source of [
    "import {} from 'm' + x;",
    "export * from 'm'.name;",
    "import x = require('m', y);",
    "import source 'm' as T;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const [source, owner, type] of [
    ["import {} from ('m') + x;", "import_declaration", "binary_expression"],
    ["export * from ns.name;", "export_declaration", "member_expression"],
    [
      "import x = require(import<T>);",
      "external_module_reference",
      "instantiation_expression",
    ],
    ["import false, x;", "import_declaration", "sequence_expression"],
    ["import source /m/;", "import_declaration", "regex_literal"],
    ["import defer [x];", "import_declaration", "array"],
    [String.raw`export {} from \u0078;`, "export_declaration", "identifier"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.descendantsOfType(owner)[0];
    assert.equal(node.childForFieldName("source")?.type, type, source);
  }
});

test("from can be the binding after a phase or a type-only modifier", () => {
  const parser = createParser();
  for (const { source, phase, binding, specifier } of [
    {
      source: "import source from from import<T>;",
      phase: "source",
      binding: "from",
      specifier: "import<T>",
    },
    { source: "import defer from 'm';", binding: "defer", specifier: "'m'" },
    {
      source: "import defer data from mod;",
      phase: "defer",
      binding: "data",
      specifier: "mod",
    },
    { source: "import type from from 'm';", binding: "from", specifier: "'m'" },
    {
      source: "import type from import<T>;",
      binding: "type",
      specifier: "import<T>",
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.firstNamedChild;
    assert.ok(node);
    assert.equal(node.childForFieldName("phase")?.type, phase, source);
    assert.equal(node.childForFieldName("clause")?.text, binding, source);
    assert.equal(node.childForFieldName("source")?.text, specifier, source);
  }
  for (const source of [
    "import type from from;",
    "import source from x;",
    "import defer from x;",
    String.raw`export {} from\u0078;`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("only imports attach attributes across a line break after the module specifier", () => {
  const parser = createParser();
  for (const source of [
    "import x from mod\nwith { type: info.kind };",
    "export * from 'm' with { type: info.kind };",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const attributes = root.firstNamedChild?.childForFieldName("attributes");
    const entry = attributes?.firstNamedChild;
    assert.equal(entry?.childForFieldName("value")?.type, "member_expression");
  }
  const root = parser.parse("export * from mod\nwith (o) s();").rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root.namedChildren.map((child) => child.type),
    ["export_declaration", "with_statement"],
  );
  assert.equal(
    parser.parse("export {x} from mod /*\n*/ with { type: 'json' };").rootNode
      .hasError,
    true,
  );
});

test("an import type requires a type and accepts only a with clause for options", () => {
  const parser = createParser();
  for (const source of [
    "type T = import(x + 1);",
    "type T = import('m', { type: 'json' });",
    "type T = import('m', { with: { x } });",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("only a statement boundary can separate a bare instantiation from the next expression", () => {
  const parser = createParser();
  for (const type of [
    "T",
    "A<B>, C",
    "A | B",
    "typeof ns.value",
    "T\n.Member",
    '{key: "value"}',
  ]) {
    const term = `f<${type}>`;
    const root = parser.parse(`const v = ${term}\nx;`).rootNode;
    assert.equal(root.hasError, false, term);
    assert.deepEqual(
      root.namedChildren.map((n) => n.type),
      ["lexical_declaration", "expression_statement"],
    );
    assert.equal(
      root.descendantsOfType("instantiation_expression")[0]?.text,
      term,
    );
    for (const expression of [`(${term}\nx)`, `(a + ${term}\n!x)`])
      assert.equal(
        parser.parse(expression).rootNode.hasError,
        true,
        expression,
      );
  }
});

test("a binding followed by an arrow starts a function type in a return annotation", () => {
  const parser = createParser();
  for (const head of [
    "(c)",
    "(/* before */ string /* after */)",
    "([a, ...b])",
    "({p: [x]})",
    "(readonly x)",
    "(public [a])",
    "(readonly {p: T})",
  ]) {
    const signature = `${head} => R`;
    const incomplete = `x = (b): ${signature};`;
    assert.equal(parser.parse(incomplete).rootNode.hasError, true, incomplete);
    const root = parser.parse(`x = (b): ${signature} => b;`).rootNode;
    assert.equal(root.hasError, false, signature);
    const arrow = root.descendantsOfType("arrow_function")[0];
    const result = arrow.childForFieldName("return_type")?.namedChild(0);
    assert.equal(result?.type, "function_type");
    assert.equal(result?.childForFieldName("parameters")?.text, head);
    assert.equal(result?.childForFieldName("return_type")?.text, "R");
    assert.equal(arrow.childForFieldName("body")?.text, "b");
  }
  for (const type of [
    "(C.D)",
    "((c))",
    "([T[]])",
    "({p: A | B})",
    "(readonly [a: T])",
    "(readonly\n[a])",
    "(true)",
    "(in)",
    "keyof (c)",
    "A | (c)",
    "A & (c)",
  ]) {
    const root = parser.parse(`x = (b): ${type} => b;`).rootNode;
    assert.equal(root.hasError, false, type);
    assert.equal(root.descendantsOfType("function_type").length, 0, type);
    assert.equal(root.descendantsOfType("arrow_function").length, 1, type);
  }
  for (const type of ["T extends U ? X : (c)", "Box<in>"]) {
    const source = `x = (b): ${type} => b;`;
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
  const root = parser.parse("x = a ? (b) : (c) => d;").rootNode;
  assert.equal(root.hasError, false);
  const conditional = root.descendantsOfType("conditional_expression")[0];
  assert.equal(
    conditional.childForFieldName("alternative")?.type,
    "arrow_function",
  );
});

test("abstract joins new on the next line except in a union operand", () => {
  const parser = createParser();
  for (const source of [
    "type A = abstract\nnew () => B;",
    "type A = B | (abstract\nnew () => C);",
    "type A = B | abstract\nnew C;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
  const source = "type A = abstract\nnew B;";
  assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a modifier alone cannot commit a comparison to a function type argument", () => {
  const parser = createParser();
  for (const [source, kind] of [
    ["f<(public in x)>(v);", "binary_expression"],
    ["f<(public [a, b])>(v);", "binary_expression"],
    ["f<(x as T)>(v);", "binary_expression"],
    ["f<(x < y)>(v);", "binary_expression"],
    ["f<(public [a])>(v);", "call_expression"],
    ["f<(public [a, b]) => T>(v);", "call_expression"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.firstNamedChild?.childForFieldName("expression")?.type,
      kind,
      source,
    );
  }
  const source = "f<(public x: T)>(v);";
  assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("angles hold type arguments only if every item between them is a type", () => {
  const parser = createParser();
  for (const { count, sources } of [
    {
      count: 0,
      sources: [
        "a < (b > (c));",
        "a << 8 > (b);",
        "a < b > class {};",
        "a < b > function () {};",
        "a < b > .5;",
        "a < b.#p > c;",
        "a < b || c > (d);",
        "f<[A<b, ...C]>(x);",
        "f<(a, 1)>(x);",
        "f<{ a: b as (c) => T }>(x);",
        "f<{ a: () => { b: c < d; e } }>(x);",
        "f<<T as const, a>(x);",
        "f<typeof <extends>(x);",
      ],
    },
    {
      count: 1,
      sources: [
        "f<(a: ?? U) => b>(x);",
        "f<([a = new Map<T, U>()]) => b>(x);",
        "f<({ [a << 1]: b }) => c>(x);",
        "x = f<infer.U>;",
        String.raw`f<str\u0069ng>(x);`,
      ],
    },
  ])
    for (const source of sources) {
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const calls = root.descendantsOfType([
        "call_expression",
        "instantiation_expression",
      ]);
      assert.equal(calls.length, count, source);
    }
});

test("a shift before a type assertion opens no type arguments", () => {
  const source = "f<<<A<B<C>>>(x);";
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  const shift = root.descendantsOfType("binary_expression")[0];
  assert.equal(shift?.childForFieldName("operator")?.text, "<<");
  assert.equal(shift?.childForFieldName("right")?.type, "type_assertion");
});

test("a longer operator is no star type and a dot needs a name or type arguments", () => {
  const parser = createParser();
  for (const source of [
    "let x: **;",
    "x as **y;",
    "type R = typeof *;",
    "let x: A. | B;",
    "let x: A.\n;",
    'let x: import("m").<T>;',
    "class C implements A.<T> {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "let x: *= 1;",
    "x as * * y;",
    "f<*>(x);",
    "let x: string.<T>;",
    "let x: A.<<T>() => U>;",
    "let x: typeof a.<<T>() => U>;",
    "let x: A.\nB;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("the end of the source ends the search for the end of a type argument list", () => {
  const parser = createParser();
  for (const source of [
    "f<<U extends/=>/",
    "f<(a, @a ??",
    "f<(a = class extends b ??",
    "f<(a, @a ?.",
    "f<{ get a() { b<",
    `${"f<(a = { b: ".repeat(12)}`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("typeof takes type arguments at a double less-than sign only after an import", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        'let x: typeof import("m")<<T>() => T>;',
        'let x: typeof import("m").a<<T>() => T>;',
        "x as typeof a << b;",
      ],
    },
    {
      valid: false,
      sources: [
        "let x: typeof a<<T>() => T>;",
        "let x: typeof a.b<<T>() => T>;",
        "let x: typeof this<<T>() => T>;",
        "x as T << b;",
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("a function type in the extends operand of a conditional type cannot return a bare conditional type", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "type T = A extends () => infer R extends V ? R : never ? 1 : 2;",
        "type T = A extends (() => infer R extends V) ? R : never;",
        "type T = A extends (!infer R extends V) ? R : never;",
        "type T = A extends [() => infer R extends V ? R : never] ? 1 : 2;",
        "type T = A extends (() => R extends V ? R : never) ? 1 : 2;",
        "type T = A extends infer R extends V ? R : never;",
        "type T = () => infer R extends V ? R : never;",
      ],
    },
    {
      valid: false,
      sources: [
        "type T = A extends () => infer R extends V ? R : never;",
        "type T = A extends () => R extends V ? R : never;",
        "type T = A extends !infer R extends V ? R : never;",
        "type T = A extends infer R extends V ? 1 : 2 ? 3 : 4;",
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("a type parameter constraint takes an expression only where it is a complete unary operand", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "function f<T extends +U>() {}",
        'function f<T extends -"a" = U>() {}',
        "class C<T extends super.x> {}",
        "class C<T extends #p> {}",
        "x = <T extends class {}>() => x;",
        "x = <T extends /re/>() => x;",
        "type F = <T extends -U>() => void;",
        "type F = <T extends ++x ** y ** z>() => void;",
      ],
    },
    {
      valid: false,
      sources: [
        "x = <T extends -U | V>() => x;",
        "type F = <T extends ++x as U ** y>() => void;",
        "x = <T extends -U<V>>() => x;",
        "type F = <T extends await U>() => void;",
        "type F = A extends infer T extends -U ? 1 : 2;",
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("any word can label a tuple element and a private name only after a rest marker", () => {
  const parser = createParser();
  for (const [source, spelling, kind] of [
    ["type T = [function: U];", "function", "identifier"],
    ["type T = [new: U];", "new", "identifier"],
    ["type T = [break: U];", "break", "identifier"],
    ["type T = [A, class: U];", "class", "identifier"],
    [
      String.raw`type T = [v\u{6f}id?: U];`,
      String.raw`v\u{6f}id`,
      "identifier",
    ],
    [
      String.raw`type T = [...\u0062reak: U[]];`,
      String.raw`\u0062reak`,
      "identifier",
    ],
    ["type T = [... /* gap */ #x: U[]];", "#x", "private_identifier"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const member = root.descendantsOfType("named_tuple_member")[0];
    const name = member.childForFieldName("name");
    assert.equal(name?.type, kind, source);
    assert.equal(name?.text, spelling, source);
  }
  for (const source of [
    "type T = [#x: U];",
    "type T = [...'label': U[]];",
    "type T = [...1: U[]];",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("type list starters, expression operands and declaration names restrict reserved words", () => {
  const parser = createParser();
  for (const source of [
    "type R = F<break>;",
    "type R = F<(break)>;",
    "type R = F<extends>;",
    "type R = F<??T>;",
    "type R = [(break)];",
    "type R = A[(break)];",
    "type R<T extends (break)> = T;",
    "const x = typeof break;",
    "type break = T;",
    "type R = { [class in T]: U };",
    "type R = { readonly [class in T]: U };",
    "interface I extends function {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const [source, node, spelling] of [
    ["type R = F<A | (break)>;", "parenthesized_type", "(break)"],
    ["type R = keyof new.Member<T>[];", "array_type", "new.Member<T>[]"],
    ["type R = keyof extends[];", "array_type", "extends[]"],
    ["type R = ??T;", "type_operator", "??T"],
    [
      String.raw`type R = typeof \u0062reak.x;`,
      "member_expression",
      String.raw`\u0062reak.x`,
    ],
    ['type R = typeof import("x").default;', "import_type", 'import("x")'],
    ["f<function>(x);", "type_arguments", "<function>"],
    ["for (<T extends in>() => 1;;);", "type_parameter", "T extends in"],
    ["type R<T extends in> = T;", "type_parameter", "T extends in"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(root.descendantsOfType(node)[0]?.text, spelling, source);
  }
});

test("a modifier word names the type parameter at its end and before extends", () => {
  const parser = createParser();
  for (const [parameter, name] of [
    ["static", "static"],
    ["static static", "static"],
    ["static static extends U", "static"],
    ["readonly extends U", "readonly"],
    ["static static T", "T"],
    ["export T", "T"],
    ["in\nexport T", "T"],
  ])
    for (const source of [
      `class C<${parameter}> {}`,
      `type F = <${parameter}>() => void;`,
      `x = <${parameter}>() => 1;`,
    ]) {
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const node = root.descendantsOfType("type_parameter")[0];
      assert.equal(node?.childForFieldName("name")?.text, name, source);
    }
});

test("generic arrow functions take the modifiers and names of other type parameters", () => {
  const parser = createParser();
  for (const prefix of ["", "async "]) {
    const head = `x = ${prefix}`;
    for (const parameters of [
      "in /* comment */ T",
      "out T",
      "const in T",
      "T, in U",
      "inout",
      "readonly",
      "string",
      "keyof extends [U]",
      "unique extends U = V",
      "asserts extends U, V",
    ]) {
      const root = parser.parse(`${head}<${parameters}>(x: T) => x;`).rootNode;
      assert.equal(root.hasError, false, parameters);
      const arrow = root.descendantsOfType("arrow_function")[0];
      assert.equal(
        arrow.childForFieldName("type_parameters")?.text,
        `<${parameters}>`,
      );
    }
  }
  const root = parser.parse("type F = <in T>(x: T) => T;").rootNode;
  assert.equal(root.hasError, false);
  const signature = root.descendantsOfType("function_type")[0];
  assert.equal(signature.childForFieldName("type_parameters")?.text, "<in T>");
  for (const { source, hasError } of [
    { source: "x = <await>(value);", hasError: false },
    { source: "x = <await>(value: T) => value;", hasError: true },
    {
      source: "function f() { x = <await extends T>(value: T) => value; }",
      hasError: false,
    },
    {
      source: "function* f() { x = <yield>(value: T) => value; }",
      hasError: true,
    },
    { source: "x = <out extends T ? A : B>value;", hasError: false },
    { source: "x = <keyof extends[]>value;", hasError: false },
    { source: "x = <readonly export T>() => 1;", hasError: false },
    { source: "x = <const \u00e9>() => 1;", hasError: false },
    { source: "x = <out \ud842\udfb7, T>() => 1;", hasError: false },
    {
      source: "x = <readonly export extends T ? A : B>value;",
      hasError: false,
    },
    { source: "x = <asserts extends T ? A : B>value;", hasError: true },
  ])
    assert.equal(parser.parse(source).rootNode.hasError, hasError, source);
});

test("TypeScript names use Unicode 15.1 in source and in identifier escapes", () => {
  const parser = createParser();
  function checkIdentifier(point, start, continuation) {
    const hex = point.toString(16);
    for (const spelling of [String.fromCodePoint(point), `\\u{${hex}}`]) {
      for (const [name, accepted] of [
        [spelling, start],
        [`a${spelling}`, continuation],
      ]) {
        for (const source of [
          `let ${name} = 1;`,
          `class C { #${name}; }`,
          `type ${name} = number;`,
        ]) {
          assert.equal(
            parser.parse(source).rootNode.hasError,
            !accepted,
            source,
          );
        }
      }
    }
  }

  for (const point of [0x2ebf0, 0x2ee5d]) checkIdentifier(point, true, true);
  for (const point of [0x200c, 0x200d, 0x30fb])
    checkIdentifier(point, false, true);
  for (const point of [0x2ee5e, 0x1c89, 0x105c0, 0x0558, 0x05c8])
    checkIdentifier(point, false, false);
});

test("an unclosed character class cannot consume a line terminator", () => {
  const parser = createParser();
  for (const end of ["\n", "\r", "\u2028", "\u2029"]) {
    const source = `/[a/[b${end}]/;`;
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
});

test("a character class escape can bound a range only without the u and v flags", () => {
  const parser = createParser();
  for (const range of ["\\d-x", "ab-\\d", "\\w-\\d", "--\\d"]) {
    assert.equal(parser.parse(`/[${range}]/;`).rootNode.hasError, false, range);
    for (const flag of ["u", "v"])
      assert.equal(
        parser.parse(`/[${range}]/${flag};`).rootNode.hasError,
        true,
        `${range} ${flag}`,
      );
  }
  for (const characters of ["\\d-", "-\\d", "a-c\\d-", "\\p{L}-"])
    assert.equal(
      parser.parse(`/[${characters}]/u;`).rootNode.hasError,
      false,
      characters,
    );
});

test("regular expression flags may repeat but cannot be unknown or combine u and v", () => {
  const parser = createParser();
  for (const flags of ["gg", "ugu", "vv"])
    assert.equal(parser.parse(`/a/${flags};`).rootNode.hasError, false, flags);
  for (const flags of ["uv", "vu", "gx", "g1"])
    assert.equal(parser.parse(`/a/${flags};`).rootNode.hasError, true, flags);
});

test("regular expression group names use Unicode 18 in every flag mode", () => {
  const parser = createParser();
  for (const flags of ["", "u", "v"]) {
    const name = "\u0558\u05c8\u{105c0}";
    const source = `/(?<${name}>x)/${flags};`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("regex_identifier_text")[0]?.text,
      name,
    );
    const invalid = `/(?<\u05c8>x)/${flags};`;
    assert.equal(parser.parse(invalid).rootNode.hasError, true, invalid);
  }
});

test("regular expression flags preserve the pattern body, supplementary identifier and lazy modifier", () => {
  const parser = createParser();
  for (const flags of ["", "u", "v"]) {
    const root = parser.parse(`/(?<𝒜>a)\\1{2}?/${flags};`).rootNode;
    assert.equal(root.hasError, false);
    const [pattern] = root.descendantsOfType("regex_pattern");
    assert.equal(pattern.childForFieldName("body")?.type, "regex_disjunction");
    assert.equal(
      pattern.descendantsOfType("regex_identifier_text")[0].text,
      "𝒜",
    );
    const [quantifier] = pattern.descendantsOfType("regex_quantifier");
    assert.equal(quantifier.childForFieldName("modifier")?.text, "?");
  }
});

test("a group name takes any surrogate pair only without the u and v flags", () => {
  const parser = createParser();
  for (const [source, valid] of Object.entries({
    "/(?<😀>a)\\k<😀>/;": true,
    "/(?<a😀>a)/;": true,
    "/(?<\\u0061😀>a)/;": true,
    "/(?<😀>a)/u;": false,
    "/(?<a😀>a)/v;": false,
    "/(?<\\u0061😀>a)/u;": false,
    "/(?<a>a)\\k<a😀>/u;": false,
  }))
    assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("const assertions keep compound types distinct from the bare keyword", () => {
  const parser = createParser();
  for (const [text, kind] of [
    ["const", "const"],
    [String.raw`\u0063onst`, "const"],
    [String.raw`con\u{73}t[]`, "array_type"],
    [String.raw`\u0063onst.T`, "nested_type_identifier"],
    ["const[]", "array_type"],
    ["const.T", "nested_type_identifier"],
    ["const | U", "union_type"],
    ["const & U", "intersection_type"],
    ["const[K]", "indexed_access_type"],
    ["const<T>", "generic_type"],
    ["const?", "optional_type"],
  ]) {
    for (const source of [`<${text}>x;`, `x as ${text};`]) {
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const assertion = root.firstNamedChild?.firstNamedChild;
      const type = assertion?.childForFieldName("type");
      assert.equal(type?.type, kind, source);
      assert.equal(type?.text, text, source);
    }
  }
  for (const operator of [
    "as T",
    "satisfies T",
    "in y",
    "/!y",
    "/y",
    "<= y",
    "\n.5",
    "\n[K]",
    "\n!y",
    "\n<T>y",
  ]) {
    const source = `x as const ${operator};`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(root.descendantsOfType("const").length, 1, source);
  }
});

test("a template type without substitutions keeps each escape with its original spelling", () => {
  const root = createParser().parse(
    `f<\`a\\8\\x41\\u00z\\\${T}\\9\`>(x);`,
  ).rootNode;
  assert.equal(root.hasError, false);
  const call = root.descendantsOfType("call_expression")[0];
  const type = call.childForFieldName("type_arguments")?.firstNamedChild;
  assert.equal(type?.type, "template_literal_type");
  assert.deepEqual(
    type?.namedChildren.map((child) => [child.type, child.text]),
    [
      ["template_content", "a"],
      ["invalid_escape_sequence", "\\8"],
      ["escape_sequence", "\\x41"],
      ["invalid_escape_sequence", "\\u00"],
      ["template_content", "z"],
      ["escape_sequence", "\\$"],
      ["template_content", "{T}"],
      ["invalid_escape_sequence", "\\9"],
    ],
  );
});

test("only tagged templates can mix invalid escapes with substitutions", () => {
  const parser = createParser();
  for (const source of [
    `type T = \`\\1\${string}\`;`,
    `type T = \`\${string}\\8\`;`,
    `type T = \`\${string}\\x\${number}\`;`,
    `type T = \`\${\`\\1\${string}\`}\`;`,
    "type T = '\\1';",
    "type T = `\\1;",
    "const x = `\\1`;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);

  const root = parser.parse(`tag\`\\1\${x}\\8\`;`).rootNode;
  assert.equal(root.hasError, false);
  const template = root.descendantsOfType("template_string")[0];
  assert.deepEqual(
    template.namedChildren.map((child) => child.type),
    [
      "invalid_escape_sequence",
      "template_substitution",
      "invalid_escape_sequence",
    ],
  );
  for (const source of [
    "[a, tag`\\303\\252`];",
    "({ a, b: tag`[\\303\\252]` });",
    "(a = tag`\\x\\u{}`) => 1;",
  ]) {
    const node = parser.parse(source).rootNode;
    assert.equal(node.hasError, false, source);
    assert.equal(
      node.descendantsOfType("invalid_escape_sequence").length,
      2,
      source,
    );
  }
});

test("optional tags retain the operator, type arguments and template", () => {
  const parser = createParser();
  for (const { source, tag, types } of [
    { source: "f?.`x`;", tag: "f" },
    { source: "f?.<T>`x`;", tag: "f", types: "<T>" },
    { source: "f?.g?.<T>`x`;", tag: "f?.g", types: "<T>" },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.descendantsOfType("tagged_template")[0];
    assert.equal(node.childForFieldName("tag")?.text, tag);
    assert.equal(node.child(1)?.type, "?.");
    assert.equal(node.childForFieldName("type_arguments")?.text, types);
    assert.equal(node.childForFieldName("template")?.text, "`x`");
  }
});

test("export can introduce a parameter or a second group of decorators", () => {
  const parser = createParser();
  for (const [parameter, children] of [
    ["export @d x", ["export", "@d", "x"]],
    ["default @d {a}", ["default", "@d", "{a}"]],
    ["export default @d x", ["export", "default", "@d", "x"]],
    [
      "@a static export @b readonly x: T",
      ["@a", "static", "export", "@b", "readonly x: T"],
    ],
  ]) {
    const source = `function f(${parameter}) {}`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const params = root.firstNamedChild?.childForFieldName("parameters");
    const decorated = params?.firstNamedChild;
    assert.equal(decorated?.type, "decorated_parameter", source);
    assert.deepEqual(
      decorated?.children.map((child) => child.text),
      children,
      source,
    );
  }
  for (const source of [
    "function f(public @d x) {}",
    "type F = (export @d x) => void;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "function f(export {x}) {}",
    "function f(export type) {}",
    "function f(export @a export @b x) {}",
    "(export @d x) => 1;",
    "function f(export [x]) {}",
    "function f(export ...x) {}",
    "function f(export readonly {x}) {}",
    "type F = (x, export @d y) => void;",
    "<T>(export @d x) => 1;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("static at the end of a parameter is its name after any modifiers", () => {
  const parser = createParser();
  for (const [source, name] of [
    ["function f(static static) {}", "static"],
    ["function f(static readonly static: T) {}", "static"],
    ["function f(static export @d readonly static) {}", "static"],
    ["(static static) => 1;", "static"],
    ["function f(static static x) {}", "x"],
    ["class C { constructor(static export @d static x) {} }", "x"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const property = root.descendantsOfType("parameter_property")[0];
    assert.equal(property?.childForFieldName("name")?.text, name, source);
  }
});

test("a modifier can precede a rest or destructured parameter and can itself be a name", () => {
  const parser = createParser();
  for (const [parameter, binding] of [
    ["static\n{x}", "{x}"],
    ["public readonly [x]", "[x]"],
    ["async ...xs: T[]", "xs"],
    ["export\nx", "x"],
    ["in out x", "x"],
  ]) {
    const source = `function f(${parameter}, static) {}`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const params = root.descendantsOfType("formal_parameters")[0];
    const first = params.namedChild(0);
    assert.equal(first?.type, "parameter_property");
    assert.equal(first?.childForFieldName("name")?.text, binding);
    assert.equal(params.namedChild(1)?.type, "identifier");
  }
});

test("incomplete syntax and reserved names in restricted positions still produce errors", () => {
  const parser = createParser();
  for (const source of [
    "const,;",
    "const\nfoo();",
    "function f(const x) {}",
    "class C { static public {} }",
    "class C implements default {}",
    "@default class C {}",
    "@x[y] class C {}",
    "class C { @x.y[z] m() {} }",
    "class C { m(@new x[y] p) {} }",
    "@x<T> @y class C {}",
    "class C { m(@x<T> @y p) {} }",
    "[x as T, yield as U] = z;",
    "({ k: x!, ...yield as U } = z);",
    "import x = false;",
    "import x = ns.default;",
    "function f(): await is T {}",
    "function* g() { function f(): yield is T {} }",
    "interface I { m(): await is T; }",
    "type D = (readonly: unknown) => readonly\n is T;",
    "async function f() { ({await} = x); }",
    "l: for (;;) break await;",
    "function* g() { l: for (;;) continue yield; }",
    "type R = F<#x>;",
    "type R = A\n?;",
    "a?.;",
    "new.;",
    "import.;",
    "let x != y;",
    "x as T & y();",
    "x satisfies T | (y + z);",
    "class C { x != 1 }",
    "class C { [x: string]: T,, y }",
    "class C extends @d class {} {}",
    "type A = (T?) | U;",
    "type A = { get a?() };",
    "type A = { [K in T]: U, a: V };",
    "type A = { [K in T]: U; -readonly [L in V]: W };",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a return predicate requires an identifier followed by an unescaped is", () => {
  const parser = createParser();
  for (const source of [
    String.raw`function f(): asserts \u0069s {}`,
    String.raw`type F = () => keyof i\u0073;`,
    String.raw`function f(): \u0062reak is T {}`,
    String.raw`type F = () => cl\u0061ss is T;`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);

  for (const [source, type, parameter] of [
    [
      String.raw`type P = asserts \u0069s;`,
      "asserts_predicate",
      String.raw`\u0069s`,
    ],
    ["type P = asserts is;", "asserts_predicate", "is"],
    [
      String.raw`function f(): \u0061sserts is T {}`,
      "type_predicate",
      String.raw`\u0061sserts`,
    ],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const predicate = root.descendantsOfType(type)[0];
    assert.equal(
      predicate?.childForFieldName("parameter")?.text,
      parameter,
      source,
    );
  }
  const root = parser.parse(String.raw`function f(): \u0062reak {}`).rootNode;
  assert.equal(root.hasError, false);
  const result = root.firstNamedChild?.childForFieldName("return_type");
  assert.equal(result?.firstNamedChild?.type, "type_identifier");
});

test("only a construct signature requires the literal new keyword at a member name", () => {
  const parser = createParser();
  for (const source of [
    String.raw`type X = { \u006eew(): T };`,
    String.raw`interface I { n\u0065w /**/ <T>(): U }`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);

  const source = String.raw`type X = {
    new(): T;
    \u006eew: U;
    n\u0065w?(): U;
    readonly ne\u0077(): U;
  };`;
  const root = parser.parse(source).rootNode;
  assert.equal(root.hasError, false);
  const members = root.firstNamedChild?.childForFieldName("value");
  assert.deepEqual(
    members?.namedChildren.map((node) => node.type),
    [
      "construct_signature",
      "property_signature",
      "method_signature",
      "method_signature",
    ],
  );
});

test("an escaped keyword is an error where it would act as a modifier or an operator", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: false,
      sources: [
        "class C { g\\u0065t a() {} }",
        "class C { stat\\u0069c a }",
        "class C { e\\u0078port\na }",
        "class C { def\\u0061ult\nclass }",
        "type A = { read\\u006fnly\n[K in T]: U };",
        "l\\u0065t\na;",
        String.raw`l\u0065t [x];`,
        String.raw`for (l\u0065t of x);`,
        String.raw`us\u0069ng x = y;`,
        String.raw`typ\u0065 A = B;`,
        String.raw`f<T> a\u0073;`,
        String.raw`@func\u0074ion class C {}`,
        String.raw`x = <\u0069n T>() => x;`,
        String.raw`x = <c\u006fnst T>() => x;`,
      ],
    },
    {
      valid: true,
      sources: [
        "class C { g\\u0065t\n*a() {} }",
        "class C { static stat\\u0069c\na }",
        "class C { g\\u0065t\na() {} }",
        "class C { stat\\u0069c\na }",
        "class C { publ\\u0069c\na }",
        "class C { e\\u0078port\ntype }",
        "interface A { read\\u006fnly\n[K in T]: U }",
        String.raw`l\u0065t = 1;`,
        String.raw`l\u0065t(x);`,
        String.raw`class C extends as\u0079nc() {}`,
        String.raw`x = a + as\u0079nc(b)
{}`,
        "x = l\\u0065t\n[y];",
        "us\\u0069ng\nx;",
        String.raw`us\u0069ng [x] = y;`,
        "typ\\u0065\nA;",
        String.raw`as\u0079nc (...x);`,
        String.raw`as\u0079nc <T>(...x);`,
        String.raw`class C { as\u0079nc() {} }`,
        String.raw`x = { as\u0079nc() {} };`,
        String.raw`class C { @as\u0079nc function() {} }`,
        String.raw`let x: \u0069f;`,
        String.raw`x as ass\u0065rts in y;`,
      ],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("every binding can be definitely assigned but only an identifier begins one on the next line", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    {
      valid: true,
      sources: [
        "let a!: T, {b}! = c;",
        "for (let [a]!: T of b);",
        "class C { 'a'!: T }",
        "const\nx;",
      ],
    },
    {
      valid: false,
      sources: ["let {a} != b;", "const\n#p in x;", "var\n#p;"],
    },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("only const can precede enum on the next line in one declaration", () => {
  const parser = createParser();
  for (const prefix of ["", "declare ", "export ", "@d "]) {
    const source = `${prefix}const\nenum A {}`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(root.descendantsOfType("enum_declaration").length, 1, source);
    assert.equal(
      root.descendantsOfType("lexical_declaration").length,
      0,
      source,
    );
  }
  const root = parser.parse("var\nenum A {}").rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root.namedChildren.map((child) => child?.type),
    ["variable_statement", "enum_declaration"],
  );
});

test("a slash after a contextual word divides unless the word starts another construct", () => {
  const parser = createParser();
  for (const word of ["using", "type", "async", "declare", "public", "let"]) {
    const source = `${word} /x;`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const division = root.descendantsOfType("binary_expression")[0];
    assert.equal(division?.childForFieldName("left")?.text, word, source);
  }
});

test("global without a body declares only before a word that is no keyword or after a decorator", () => {
  const parser = createParser();
  for (const source of [
    "global\nfoo;",
    "global /*\n*/ foo;",
    "global\nexport {};",
    "declare global\nfoo;",
    "public global\nfoo;",
    "if (a) global\nfoo;",
    "@d global;",
    "@d export global\n(x);",
    String.raw`@d \u0067lobal`,
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const [declaration] = root.descendantsOfType("global_declaration");
    assert.ok(declaration, source);
    assert.equal(declaration.childForFieldName("body"), null, source);
  }
  for (const source of [
    "global;",
    "global\nlet x;",
    "global\nasync();",
    "global\n\\u0074ype;",
    "global\n(x);",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(root.firstNamedChild?.type, "expression_statement", source);
  }
  for (const source of ["global foo;", "export global;", "public global;"])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("as after a type modifier names an alias but no re-exported binding", () => {
  const parser = createParser();
  for (const { valid, sources } of [
    { valid: true, sources: ["type as = 1;", "export type as = 1;"] },
    { valid: false, sources: ['export type as from "m";'] },
  ])
    for (const source of sources)
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("type directly after declare begins an alias and cannot stand alone", () => {
  const parser = createParser();
  for (const { source, valid } of [
    { source: "declare type\nA = 1;", valid: true },
    { source: "declare type;", valid: false },
  ])
    assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
});

test("an escaped declare before a name forms a separate expression statement", () => {
  const parser = createParser();
  const root = parser.parse(String.raw`\u0064eclare x;`).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root.namedChildren.map((statement) => [
      statement.type,
      statement.childForFieldName("expression")?.text,
    ]),
    [
      ["expression_statement", String.raw`\u0064eclare`],
      ["expression_statement", "x"],
    ],
  );
  assert.equal(
    parser.parse(String.raw`\u0064eclare const x: T;`).rootNode.hasError,
    true,
  );
});

test("an escaped type operator is a type name without an operand", () => {
  const parser = createParser();
  for (const word of [String.raw`\u006beyof`, String.raw`\u0075nique`]) {
    const source = `type X = ${word};`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const value = root.firstNamedChild?.childForFieldName("value");
    assert.equal(value?.type, "type_identifier", source);
    const operand = `type X = ${word} T;`;
    assert.equal(parser.parse(operand).rootNode.hasError, true, operand);
  }
});

test("a keyword followed directly by an identifier escape is part of one name", () => {
  const parser = createParser();
  for (const source of [
    String.raw`export const\u0078 = 1;`,
    String.raw`value instanceof\u{54};`,
    String.raw`for (x of\u0079);`,
    String.raw`class C extends\u0042 {}`,
    String.raw`@d class\u0045 {}`,
    String.raw`switch (x) { case\u0079: }`,
    String.raw`export { a as\u0062 };`,
    String.raw`type M = { [K in\u0054]: U };`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  const root = parser.parse(String.raw`const\u0078 = 1;`).rootNode;
  assert.equal(root.hasError, false);
  const name = root.descendantsOfType("identifier")[0];
  assert.deepEqual([name.startIndex, name.endIndex], [0, 11]);
});

test("TypeScript and ECMAScript regex preserve the UCD property totals", () => {
  for (const { tables, version, sources, totals } of [
    {
      tables: data.languages.typescript,
      version: "15.1.0",
      sources: [
        "DerivedCoreProperties.txt",
        "extracted/DerivedGeneralCategory.txt",
      ],
      totals: { ID_Continue: 140_108, ID_Start: 136_967, Space_Separator: 17 },
    },
    {
      tables: data.languages.js_regex,
      version: "18.0.0",
      sources: ["DerivedCoreProperties.txt"],
      totals: { ID_Continue: 162_100, ID_Start: 158_739 },
    },
  ]) {
    assert.equal(tables.version, version);
    const ucd = `https://www.unicode.org/Public/${version}/ucd`;
    assert.deepEqual(
      tables.sources,
      sources.map((file) => `${ucd}/${file}`),
    );
    assert.deepEqual(Object.keys(tables.properties), Object.keys(totals));
    for (const [property, total] of Object.entries(totals)) {
      let previous = -2;
      let count = 0;
      for (const [first, last] of tables.properties[property]) {
        assert.ok(first > previous + 1 && first <= last);
        count += last - first + 1;
        previous = last;
      }
      assert.equal(count, total, `${version} ${property}`);
    }
  }
});
