import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createParser } from "./support/parser.js";

const nodeTypes = JSON.parse(
  readFileSync(new URL("../src/node-types.json", import.meta.url), "utf8"),
);

test("a field name finds only a direct child of the node", () => {
  const parser = createParser();
  const fieldNames = new Set(
    nodeTypes.flatMap(({ fields = {} }) => Object.keys(fields)),
  );
  for (const source of [
    "v = a < b as T;",
    "v = a && b * c as T ** d;",
    "a?.b!`t`;",
    "({ ...a } = b);",
    "[...a] = b;",
    "for (const x: T of y);",
    "class C { static async m<T>(p): T {} }",
    "class C { m(@d private x: T = 1) {} }",
    "x = <T extends U = V>(a) => a;",
    "f<<T extends U = V>() => T>(a);",
    "namespace a.#b.c {}",
    String.raw`function f(\u0074his: T) {}`,
    String.raw`x = new.t\u0061rget;`,
    String.raw`throw decl\u0061re x;`,
    String.raw`/(?:a)[b-c]{1,2}?|(?<n>\cA)\k<n>/;`,
    String.raw`/(?=a)[\p{L}]\u{61}/u;`,
    String.raw`/[[a]&&\q{b}]/v;`,
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const nodes = [root];
    for (const node of nodes) {
      nodes.push(...node.children);
      for (const name of fieldNames) {
        const index = node.children.findIndex(
          (_, position) => node.fieldNameForChild(position) === name,
        );
        assert.equal(
          node.childForFieldName(name)?.id,
          node.children[index]?.id,
          `${source}: ${name} of ${node.type} ${node.text}`,
        );
      }
    }
  }
});

test("node types record a child that every production has once as required and single", () => {
  for (const { type, field } of [
    { type: "do_statement", field: "condition" },
    { type: "import_declaration", field: "source" },
    { type: "member_expression", field: "property" },
    { type: "type_annotation" },
  ]) {
    const node = nodeTypes.find((entry) => entry.type === type);
    const { multiple, required } = field ? node.fields[field] : node.children;
    assert.deepEqual(
      { multiple, required },
      { multiple: false, required: true },
      type,
    );
  }
});

test("a node ends at its last token before trailing whitespace and comments", () => {
  const parser = createParser();
  for (const { source, type, text } of [
    { source: "x => y /* c */;", type: "arrow_function", text: "x => y" },
    { source: "x ? y => z : w;", type: "arrow_function", text: "y => z" },
    {
      source: "[async x => y /* c */];",
      type: "arrow_function",
      text: "async x => y",
    },
    { source: "a + b /* c */\n;", type: "binary_expression", text: "a + b" },
    { source: "x as T /* c */ + y;", type: "as_expression", text: "x as T" },
    {
      source: "type A = infer U /* c */;",
      type: "infer_type",
      text: "infer U",
    },
    { source: "type A = B | C /* c */;", type: "union_type", text: "B | C" },
    {
      source: "type A = () => B /* c */;",
      type: "function_type",
      text: "() => B",
    },
    {
      source: "let x = 1\n/** c */\nfunction f() {}",
      type: "lexical_declaration",
      text: "let x = 1",
    },
    { source: "class C { a // c\n b }", type: "class_field", text: "a" },
    {
      source: "do a; while (b) /* c */ d",
      type: "do_statement",
      text: "do a; while (b)",
    },
    { source: "throw // c\na", type: "throw_statement", text: "throw" },
    { source: "{ var /* c */ }", type: "variable_statement", text: "var" },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(root.descendantsOfType(type)[0]?.text, text, source);
  }
});
