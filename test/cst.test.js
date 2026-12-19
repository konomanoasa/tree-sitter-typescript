import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "./support/parser.js";

test("escaped type and global keywords retain their source spelling and grammatical role", () => {
  const parser = createParser();
  const type = String.raw`\u0074ype`;
  const global = String.raw`globa\u{6c}`;
  for (const [source, owner, word, kind] of [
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
    const leaf = parent?.children.find((child) => child.type === kind);
    assert.ok(leaf, source);
    const start = source.indexOf(word);
    assert.deepEqual(
      [leaf.text, leaf.startIndex, leaf.endIndex, leaf.isNamed],
      [word, start, start + word.length, kind === "identifier"],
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

test("a leading BOM retains source offsets and an embedded BOM remains string content", () => {
  const source = "\uFEFFconst\uFEFFx: T = '\uFEFF';";
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual([root.startIndex, root.endIndex], [1, source.length]);
  const declaration = root.descendantsOfType("variable_declarator")[0];
  const name = declaration.childForFieldName("name");
  const content = declaration.descendantsOfType("string_content")[0];
  assert.deepEqual([name?.text, name?.startIndex, name?.endIndex], ["x", 7, 8]);
  assert.deepEqual(
    [content.text, content.startIndex, content.endIndex],
    ["\uFEFF", 15, 16],
  );
});

test("U+0085 and U+200B separate tokens without ending a return statement or line comment", () => {
  const parser = createParser();
  for (const space of ["\u0085", "\u200B"]) {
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
