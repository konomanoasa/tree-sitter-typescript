import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createTreeSitter } from "../scripts/tree-sitter.js";
import { leafText, snapshot } from "./support/cst.js";
import { createParser } from "./support/parser.js";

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
    const expectedTree = snapshot(parser.parse(source).rootNode);
    for (let bufferSize = 2; bufferSize <= index + 2; bufferSize++) {
      const root = parser.parse(source, null, { bufferSize }).rootNode;
      assert.deepEqual(
        snapshot(root),
        expectedTree,
        JSON.stringify({ source, bufferSize }),
      );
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
      assert.deepEqual(leafText(root), leafText(expected), source);
    }
  }
});
