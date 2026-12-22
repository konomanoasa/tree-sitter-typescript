import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import language from "@konomanoasa/tree-sitter-typescript";
import Parser from "tree-sitter";
import { root, run } from "./support/build.js";
import { createParser } from "./support/parser.js";

test("the CLI selects TypeScript for .ts and highlights type, value and contextual keyword roles", () => {
  using scratch = mkdtempDisposableSync(
    join(tmpdir(), "typescript-highlight-"),
  );
  const grammars = join(scratch.path, "parsers");
  mkdirSync(grammars);
  symlinkSync(root, join(grammars, "tree-sitter-typescript"), "junction");
  const names = Object.keys(
    JSON.parse(readFileSync(join(root, ".tsqueryrc.json"), "utf8"))
      .valid_captures.highlights,
  );
  const config = join(scratch.path, "config.json");
  writeFileSync(
    config,
    JSON.stringify({
      "parser-directories": [grammars],
      theme: Object.fromEntries(names.map((name, index) => [name, index + 17])),
    }),
  );
  const captures = join(scratch.path, "captures.txt");
  writeFileSync(captures, `${names.join("\n")}\n`);
  const path = join(scratch.path, "example.ts");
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
    ["x", "variable"],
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
    ["@"],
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
    ["@"],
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
  ];
  const source = segments.map(([text]) => text).join("");
  writeFileSync(path, source);
  const html = run(
    process.execPath,
    [
      join(root, "scripts/tree-sitter.js"),
      "highlight",
      "--check",
      "--captures-path",
      captures,
      "--config-path",
      config,
      "--html",
      "--layout",
      "fragment",
      "--style",
      "classes",
      path,
    ],
    scratch.path,
  );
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

test("Quoted and unquoted signatures and enum members preserve escapes and computed names", () => {
  const source = [
    'interface I { key: T; "x": T; "run"(): T; [key]: T }',
    'enum Color { Red, "Blue", "Light\\nBlue" }',
  ].join("\n");
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  const roles = new Map();
  for (const { name, node } of query.captures(root)) {
    if (
      ["key", "x", "run", "Red", "Blue", "Light", "\\n"].includes(node.text)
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
      ["key", "variable"],
      ["Red", "constant"],
      ["Blue", "constant"],
      ["Light", "constant"],
      ["\\n", "string.escape"],
      ["Blue", "constant"],
    ],
  );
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
