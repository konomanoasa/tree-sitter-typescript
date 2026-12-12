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
