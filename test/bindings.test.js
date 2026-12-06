import assert from "node:assert/strict";
import { test } from "node:test";
import { typescript as language } from "@konomanoasa/tree-sitter-typescript";
import Parser from "tree-sitter";

test("Node.js exposes a typed declaration, its metadata and type capture", () => {
  const parser = new Parser();
  parser.setLanguage(language);
  assert.equal(parser.getLanguage(), language);
  const source = "export const item: Box = value;";
  const root = parser.parse(source).rootNode;
  assert.equal(root.type, "source_file");
  assert.equal(root.hasError, false);
  assert.equal(root.text, source);
  assert.ok(
    language.nodeTypeInfo.some(
      (node) => node.named && node.type === "type_annotation",
    ),
  );
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  assert.deepEqual(
    query
      .captures(root)
      .filter(({ name }) => name === "type")
      .map(({ node }) => node.text),
    ["Box"],
  );
});
