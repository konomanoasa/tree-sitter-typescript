import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import language from "@konomanoasa/tree-sitter-typescript";
import Parser from "tree-sitter";
import { createTreeSitter, root } from "../scripts/tree-sitter.js";
import { createParser } from "./support/parser.js";

test("the CLI selects TypeScript for .ts and highlights type, value and contextual keyword roles", () => {
  using runner = createTreeSitter();
  const names = Object.keys(
    JSON.parse(readFileSync(join(root, ".tsqueryrc.json"), "utf8"))
      .valid_captures.highlights,
  );
  const config = JSON.parse(readFileSync(runner.configPath, "utf8"));
  config.theme = Object.fromEntries(
    names.map((name, index) => [name, index + 17]),
  );
  writeFileSync(runner.configPath, JSON.stringify(config));
  const captures = join(runner.directory, "captures.txt");
  writeFileSync(captures, `${names.join("\n")}\n`);
  const path = join(runner.directory, "example.ts");
  const segments = [
    ["declare", "keyword.type"],
    [" "],
    ["global", "keyword.type"],
    [" "],
    ["{}", "punctuation.bracket"],
    ["\n"],
    ["type", "keyword.type"],
    [" "],
    ["I", "type.definition"],
    [" "],
    ["=", "operator"],
    [" "],
    ["intrinsic", "type.builtin"],
    [";", "punctuation.delimiter"],
    ["\n"],
    ["function", "keyword.function"],
    [" "],
    ["f", "function"],
    ["(", "punctuation.bracket"],
    ["x", "variable.parameter"],
    [":", "punctuation.delimiter"],
    [" "],
    ["unknown", "type.builtin"],
    [")", "punctuation.bracket"],
    [":", "punctuation.delimiter"],
    [" "],
    ["x", "variable.parameter"],
    [" "],
    ["is", "keyword.operator"],
    [" "],
    ["T", "type"],
    [" "],
    ["{", "punctuation.bracket"],
    [" "],
    ["return", "keyword.return"],
    [" "],
    ["true", "boolean"],
    [";", "punctuation.delimiter"],
    [" "],
    ["}", "punctuation.bracket"],
    ["\n"],
    ["async", "keyword.coroutine"],
    [" "],
    ["function", "keyword.function"],
    ["*", "operator"],
    [" "],
    ["items", "function"],
    ["(){}", "punctuation.bracket"],
    ["\n"],
    ["class", "keyword.type"],
    [" "],
    ["C", "type.definition"],
    ["{", "punctuation.bracket"],
    ["static", "keyword.modifier"],
    [" "],
    ["set", "keyword.modifier"],
    [" "],
    ["x", "function.method"],
    ["(", "punctuation.bracket"],
    ["v", "variable.parameter"],
    ["){}}", "punctuation.bracket"],
    ["\n"],
    ["@", "attribute"],
    ["x", "variable"],
    [" "],
    ["in", "keyword.modifier"],
    [" "],
    ["out", "keyword.modifier"],
    [" "],
    ["default", "keyword.modifier"],
    [" "],
    ["class", "keyword.type"],
    [" "],
    ["D", "type.definition"],
    ["{}", "punctuation.bracket"],
    ["\n"],
    ["export", "keyword.import"],
    [" "],
    ["default", "keyword.import"],
    [" "],
    ["@", "attribute"],
    ["x", "variable"],
    [" "],
    ["class", "keyword.type"],
    [" "],
    ["E", "type.definition"],
    ["{}", "punctuation.bracket"],
    ["\n"],
    ["switch", "keyword.conditional"],
    ["(", "punctuation.bracket"],
    ["x", "variable"],
    [" "],
    ["in", "keyword.operator"],
    [" "],
    ["obj", "variable"],
    ["){", "punctuation.bracket"],
    ["default", "keyword.conditional"],
    [":;", "punctuation.delimiter"],
    ["}", "punctuation.bracket"],
    ["\n"],
    ["import", "keyword.import"],
    [" "],
    ["{", "punctuation.bracket"],
    ["type", "keyword.import"],
    [" "],
    ["A", "variable"],
    ["}", "punctuation.bracket"],
    [" "],
    ["from", "keyword.import"],
    [" "],
    ['"', "punctuation.delimiter"],
    ["m", "string"],
    ['"', "punctuation.delimiter"],
    [";", "punctuation.delimiter"],
    ["\n"],
    ["import", "keyword.import"],
    [" "],
    ["defer", "keyword.import"],
    [" "],
    ["*", "operator"],
    [" "],
    ["as", "keyword.import"],
    [" "],
    ["tools", "module"],
    [" "],
    ["from", "keyword.import"],
    [" "],
    ['"', "punctuation.delimiter"],
    ["m", "string"],
    ['"', "punctuation.delimiter"],
    [";", "punctuation.delimiter"],
    ["\n"],
    ["type", "keyword.type"],
    [" "],
    ["Box", "type.definition"],
    ["<", "punctuation.bracket"],
    ["T", "type.definition"],
    [">", "punctuation.bracket"],
    [" "],
    ["=", "operator"],
    [" "],
    ["T", "type"],
    [";", "punctuation.delimiter"],
    ["\n"],
    ["const", "keyword"],
    [" "],
    ["type", "variable"],
    [":", "punctuation.delimiter"],
    [" "],
    ["Box", "type"],
    ["<", "punctuation.bracket"],
    ["number", "type.builtin"],
    [">", "punctuation.bracket"],
    [" "],
    ["=", "operator"],
    [" "],
    ["value", "variable"],
    [";", "punctuation.delimiter"],
    ["\n"],
    ["type", "keyword.type"],
    [" "],
    ["Chosen", "type.definition"],
    [" "],
    ["=", "operator"],
    [" "],
    ["typeof", "keyword.operator"],
    [" "],
    ["ns", "variable"],
    [".", "punctuation.delimiter"],
    ["value", "variable.member"],
    [";", "punctuation.delimiter"],
    ["\n"],
    ["(", "punctuation.bracket"],
    ["{", "punctuation.bracket"],
    ["key", "property"],
    [":", "punctuation.delimiter"],
    [" "],
    ["obj", "variable"],
    [".", "punctuation.delimiter"],
    ["slot", "variable.member"],
    ["}", "punctuation.bracket"],
    [" "],
    ["=", "operator"],
    [" "],
    ["src", "variable"],
    [")", "punctuation.bracket"],
    [";", "punctuation.delimiter"],
    ["\n"],
    ["x", "variable"],
    [" "],
    ["as", "keyword.operator"],
    [" "],
    ["c", "keyword"],
    ["\\u006f", "string.escape"],
    ["nst", "keyword"],
    [";", "punctuation.delimiter"],
  ];
  const source = segments.map(([text]) => text).join("");
  writeFileSync(path, source);
  const parsed = runner.run(
    ["parse", "--config-path", runner.configPath, "--quiet", path],
    { cwd: runner.directory },
  );
  assert.ifError(parsed.error);
  assert.equal(parsed.status, 0, parsed.stdout + parsed.stderr);
  const result = runner.run(
    [
      "highlight",
      "--check",
      "--captures-path",
      captures,
      "--config-path",
      runner.configPath,
      "--html",
      "--layout",
      "fragment",
      "--style",
      "classes",
      "--scope",
      "source.typescript",
      path,
    ],
    { cwd: runner.directory },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const html = result.stdout;
  const start = html.indexOf("<pre><code>");
  const end = html.indexOf("</code></pre>", start);
  assert.ok(start >= 0 && end >= start, html);
  const code = html.slice(start + "<pre><code>".length, end);
  const classes = [];
  const actual = [];
  for (const part of code.matchAll(
    /<span class='([^']*)'>|<[/]span>|([^<]+)/g,
  )) {
    if (part[1] !== undefined) classes.push(part[1].replaceAll(" ", "."));
    else if (part[0] === "</span>") classes.pop();
    else {
      const text = part[2]
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"');
      for (const char of text) actual.push([char, classes.at(-1)]);
    }
  }
  assert.deepEqual(
    actual,
    segments.flatMap(([text, capture]) =>
      [...text].map((char) => [char, capture]),
    ),
  );
});

test("Quoted, unquoted and private signatures and enum members preserve escapes and computed names", () => {
  const source = [
    'interface I { key: T; "x": T; "run"(): T; #call(): T; [key]: T }',
    'enum Color { Red, "Blue", "Light\\nBlue" }',
  ].join("\n");
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  const roles = new Map();
  for (const { name, node } of query.captures(root)) {
    if (
      ["key", "x", "run", "#call", "Red", "Blue", "Light", "\\n"].includes(
        node.text,
      )
    ) {
      roles.set(node.startIndex, [node.text, name]);
    }
  }
  assert.deepEqual(
    [...roles.values()],
    [
      ["key", "variable.member"],
      ["x", "variable.member"],
      ["run", "function.method"],
      ["#call", "function.method"],
      ["key", "variable"],
      ["Red", "constant"],
      ["Blue", "constant"],
      ["Light", "constant"],
      ["\\n", "string.escape"],
      ["Blue", "constant"],
    ],
  );
});

test("keywords and parameter names take the role of the construct that owns them", () => {
  const parser = createParser();
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  for (const [source, word, expected] of [
    ["const x = y;", "const", "keyword"],
    ["const enum E {}", "const", "keyword.modifier"],
    ["function f<const T>() {}", "const", "keyword.modifier"],
    ["x as T;", "as", "keyword.operator"],
    ["type M = { [K in T as K]: T };", "as", "keyword.operator"],
    ["export as namespace N;", "as", "keyword.import"],
    ["export as namespace N;", "namespace", "keyword.import"],
    ["namespace N {}", "namespace", "keyword.import"],
    ["type F = new () => T;", "new", "keyword.type"],
    ["interface I { new (): T }", "new", "keyword.type"],
    ["new C();", "new", "keyword.operator"],
    ["x ? y : z;", ":", "operator"],
    ["type C = A extends B ? X : Y;", ":", "operator"],
    ["class C { export x }", "export", "keyword.modifier"],
    ["({ const enum: 1 });", "const", "keyword.modifier"],
    ["type O = { const enum: T };", "const", "keyword.modifier"],
    ['import m = require("m");', "require", "keyword.import"],
    ["declare class C {}", "declare", "keyword.type"],
    ["class C { declare x: T }", "declare", "keyword.modifier"],
    ["class C { m(@d x) {} }", "x", "variable.parameter"],
    ["class C { m(@d x = 1) {} }", "x", "variable.parameter"],
    ["class C { m(@d ...x) {} }", "x", "variable.parameter"],
    ["class C { set m(@d x) {} }", "x", "variable.parameter"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const captures = query.captures(root);
    const last = captures.findLast(({ node }) => node.text === word);
    assert.equal(last?.name, expected, `${source}: ${word}`);
  }
});

test("names take the role of the construct that declares, qualifies or refers to them", () => {
  const parser = createParser();
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  for (const [source, word, expected] of [
    ["namespace N {}", "N", "module"],
    ["namespace M.N {}", "N", "module"],
    ['declare module "m" {}', "m", "module"],
    ["export as namespace N;", "N", "module"],
    ["let x: N.T;", "N", "module"],
    ["let x: M.N.T;", "N", "module"],
    ["let x: N.T;", "T", "type"],
    ["type A = infer T;", "T", "type.definition"],
    ["type M = { [K in T]: U };", "K", "type.definition"],
    ["function f(x): x is T {}", "x", "variable.parameter"],
    ["function f(x): asserts x {}", "x", "variable.parameter"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const last = query
      .captures(root)
      .findLast(({ node }) => node.text === word);
    assert.equal(last?.name, expected, `${source}: ${word}`);
  }
});

test("a leaf without its owner keeps only the capture that every owner shares", () => {
  const parser = createParser();
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  for (const { source, expected } of [
    { source: "*", expected: [] },
    { source: "-", expected: [] },
    { source: "<", expected: [] },
    { source: ":", expected: [] },
    { source: "}", expected: [] },
    { source: "void", expected: [] },
    { source: "export", expected: [["export", "keyword"]] },
    { source: "new", expected: [["new", "keyword"]] },
    {
      source: "x as",
      expected: [
        ["x", "variable"],
        ["as", "keyword"],
      ],
    },
    {
      source: "x in",
      expected: [
        ["x", "variable"],
        ["in", "keyword"],
      ],
    },
    { source: "<number", expected: [["number", "type.builtin"]] },
    {
      source: "1e+",
      expected: [
        ["1", "number"],
        ["e", "number"],
      ],
    },
    {
      source: "declare global x",
      expected: [
        ["declare", "keyword"],
        ["global", "keyword.type"],
        ["x", "variable"],
      ],
    },
    { source: "\\p", expected: [["\\p", "character.special"]] },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, true, source);
    const roles = new Map();
    for (const { name, node } of query.captures(root))
      roles.set(node.startIndex, [node.text, name]);
    assert.deepEqual([...roles.values()], expected, source);
  }
});

test("the text around an escape keeps the role of the whole name", () => {
  const parser = createParser();
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  for (const [source, expected] of [
    ["({ n\\u0061me: x });", "property"],
    ["({ n\\u0061me: x } = y);", "property"],
    ["let { n\\u0061me: x } = y;", "property"],
    ['import "m" with { n\\u0061me: "x" };', "property"],
    ['declare module "m" with { n\\u0061me: "x" } {}', "property"],
    ["class C { n\\u0061me = x }", "variable.member"],
    ["interface I { n\\u0061me: T }", "variable.member"],
    ["import.n\\u0061me;", "variable.member"],
    ["class C { n\\u0061me() {} }", "function.method"],
    ["interface I { n\\u0061me(): T }", "function.method"],
    ["x.n\\u0061me();", "function.method.call"],
    ["x.n\\u0061me``;", "function.method.call"],
    ["enum E { n\\u0061me }", "constant"],
    ["namespace n\\u0061me {}", "module"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const captures = query.captures(root);
    assert.deepEqual(
      ["n", "me"].map(
        (text) => captures.findLast(({ node }) => node.text === text)?.name,
      ),
      [expected, expected],
      source,
    );
  }
});

test("import phases and module attributes have distinct roles from names and with statements", () => {
  const parser = createParser();
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  const root = parser.parse(`import source source from "m";
import.source(source);
import.source;
import.foo;
new.foo;
declare module "*" with { type: "css", "kind": "test" } {}
with (obj) {}`).rootNode;
  assert.equal(root.hasError, false);
  const roles = new Map();
  for (const { name, node } of query.captures(root)) {
    if (["source", "with", "type", "kind", "foo"].includes(node.text)) {
      roles.set(node.startIndex, [node.text, name]);
    }
  }
  assert.deepEqual(
    [...roles.values()],
    [
      ["source", "keyword.import"],
      ["source", "variable"],
      ["source", "keyword.import"],
      ["source", "variable"],
      ["source", "keyword.import"],
      ["foo", "variable.member"],
      ["foo", "variable.member"],
      ["with", "keyword.import"],
      ["type", "property"],
      ["kind", "property"],
      ["with", "keyword"],
    ],
  );
});

test("built-in types select only the keyword or the standalone type leaf", () => {
  const parser = createParser();
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  const source = "type A = number;\ntype B = intrinsic;\ntype C = intrinsic.T;";
  assert.deepEqual(
    query
      .captures(parser.parse(source).rootNode)
      .filter(({ name }) => name === "type.builtin")
      .map(({ node }) => [node.text, node.childCount]),
    [
      ["number", 0],
      ["intrinsic", 0],
    ],
  );
});

test("built-in references select the keyword leaf", () => {
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  const source = "class C { m(): this { super.x = this; } }";
  assert.deepEqual(
    query
      .captures(createParser().parse(source).rootNode)
      .filter(({ name }) => name === "variable.builtin")
      .map(({ node }) => [node.text, node.isNamed]),
    [
      ["this", false],
      ["super", false],
      ["this", false],
    ],
  );
});

test("a bare backslash has no escape role outside a regular expression", () => {
  const parser = createParser();
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  for (const [source, expected] of [
    ["\\", ""],
    ["/\\n/;", "string.escape"],
    ["/\\d/;", "character.special"],
  ]) {
    const captures = query.captures(parser.parse(source).rootNode);
    const backslash = captures.findLast(({ node }) =>
      node.text.startsWith("\\"),
    );
    assert.equal(backslash?.name ?? "", expected, source);
  }
});

test("embedded regular expressions highlight references and repetition counts", () => {
  const parser = createParser();
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  for (const flags of ["", "u", "v"]) {
    const root = parser.parse(`/(?<😀>a)\\1{2}?/${flags};`).rootNode;
    assert.deepEqual(
      query
        .captures(root)
        .filter(
          ({ name }) => name === "string.special.symbol" || name === "number",
        )
        .map(({ name, node }) => [name, node.text]),
      [
        ["string.special.symbol", "\\"],
        ["string.special.symbol", "1"],
        ["number", "2"],
      ],
    );
  }
});

test("Unicode property name, separator and value have distinct captures", () => {
  const parser = createParser();
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  for (const flags of ["u", "v"]) {
    const root = parser.parse(`/\\p{Script=Greek}/${flags};`).rootNode;
    const final = new Map(
      query.captures(root).map(({ node, name }) => [node.text, name]),
    );
    assert.deepEqual(
      ["\\p", "Script", "=", "Greek"].map((key) => final.get(key)),
      [
        "character.special",
        "character.special",
        "punctuation.delimiter",
        "character.special",
      ],
    );
  }
});

test("comments capture only their original leaves", () => {
  const root = createParser().parse("#!run\n/* note */ x; //y").rootNode;
  assert.equal(root.hasError, false);
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  assert.deepEqual(
    query
      .captures(root)
      .filter(({ name }) => name === "comment")
      .map(({ node }) => [node.text, node.childCount]),
    [
      ["#!", 0],
      ["run", 0],
      ["/*", 0],
      [" note ", 0],
      ["*/", 0],
      ["//", 0],
      ["y", 0],
    ],
  );
});
