import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createTreeSitter } from "../scripts/tree-sitter.js";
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
      assert.deepEqual(pieces(root.descendantsOfType("regex_pattern")[0]), [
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
    assert.deepEqual(root.descendantsOfType("regex_pattern").map(pieces), [
      ["\\p", "{", "Script", "=", "Greek", "}"],
      ["[", "a", "&&", "b", "]"],
    ]);
    assert.deepEqual(pieces(root.descendantsOfType("string")[0]), [
      '"',
      "ab+",
      '"',
    ]);
    assert.deepEqual(pieces(root.descendantsOfType("template_string")[0]), [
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
    assert.deepEqual(pieces(sub), ["$", "{", "T", "}"]);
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

test("invalid UTF-8 triggers recovery where U+FFFD, NUL and isolated surrogates are source characters", () => {
  using runner = createTreeSitter();
  const input = join(runner.directory, "source.ts");
  const parser = createParser();
  const scope = "source.typescript";
  for (const [before, after] of [
    ["#!a", "b\nx;"],
    ["//", ""],
    ["/*a", "b*/"],
    ["'a", "b';"],
    ['"\\', '";'],
    ["`a", "b`;"],
    ["tag`\\", "`;"],
    ["/a", "b/;"],
    ["/[", "]/u;"],
    ["/[", "]/v;"],
    ["/\\", "/;"],
    ["type S = `a", "b`;"],
  ]) {
    writeFileSync(
      input,
      Buffer.concat([
        Buffer.from(before),
        Buffer.from([0xff]),
        Buffer.from(after),
      ]),
    );
    const result = runner.run([
      "parse",
      "--scope",
      scope,
      "--encoding",
      "utf8",
      input,
    ]);
    assert.ifError(result.error);
    assert.equal(
      result.status,
      1,
      `${scope} ${before}<ff>${after}\n${result.stdout}${result.stderr}`,
    );
    assert.match(result.stdout, /\b(?:ERROR|MISSING)\b/);
    for (const c of ["\ufffd", "\0", "\ud800", "\udfff"]) {
      const source = before + c + after;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      assert.ok(
        root.descendantForIndex(before.length).text.includes(c),
        source,
      );
    }
  }
  for (const source of ["a\ud800b;", "a\udfffb;"])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("UTF-16 buffer boundaries preserve the source text of each leaf", () => {
  const parser = createParser();
  for (const [source, expected] of [
    ["let 𝒜x = 1;", "𝒜x"],
    ["let a𝒜b = 1;", "a𝒜b"],
    ["const𝒜x = 1;", "const𝒜x"],
    ["const r = /a😀b/u;", "😀"],
    ["const r = /(?<a𝒜b>x)/u;", "a𝒜b"],
    ["function f() { await 𝒜x; }", "𝒜x"],
    ["const s = '\\😀';", "\\😀"],
    ["const s = `\\😀`;", "\\😀"],
  ]) {
    const index = source.search(/[\ud800-\udbff]/);
    for (let bufferSize = 2; bufferSize <= index + 2; bufferSize++) {
      const root = parser.parse(source, null, { bufferSize }).rootNode;
      assert.equal(root.hasError, false, source);
      assert.equal(root.descendantForIndex(index).text, expected, source);
    }
  }
});

test("UTF-16 buffer boundaries do not end a keyword before a supplementary letter", () => {
  const parser = createParser();
  for (const source of ["export const𝒜x = 1;", "x = y in𝒜;"]) {
    const index = source.search(/[\ud800-\udbff]/);
    for (let bufferSize = 2; bufferSize <= index + 2; bufferSize++)
      assert.equal(
        parser.parse(source, null, { bufferSize }).rootNode.hasError,
        true,
        `${source} ${bufferSize}`,
      );
  }
});

test("UTF-16 buffer boundaries do not change the tree of an invalid source", () => {
  const parser = createParser();
  for (const source of [
    "a😀b;",
    "1𐐀n;",
    "(x)--𐐀[y];",
    "value 😀tanceof;",
    "/a/😀;",
    "/a/𝒜g;",
  ]) {
    const expected = parser.parse(source).rootNode;
    assert.equal(expected.hasError, true, source);
    const index = source.search(/[\ud800-\udbff]/);
    for (let bufferSize = 2; bufferSize <= index + 2; bufferSize++) {
      const root = parser.parse(source, null, { bufferSize }).rootNode;
      assert.equal(root.toString(), expected.toString(), source);
      assert.deepEqual(pieces(root), pieces(expected), source);
    }
  }
});

function pieces(node) {
  return node.childCount ? node.children.flatMap(pieces) : [node.text];
}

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
      .map(pieces),
    [
      ["a", "\\u", "0062", "c"],
      ["'", "a", "\\u", "0062", "c", "'"],
      ["X"],
      ["#a", "\\u", "{", "62", "}", "c"],
      ["a", "\\u", "{", "62", "}", "c"],
    ],
  );
});
