import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "./support/parser.js";

test("every target in a chain of 40 destructuring assignments is a pattern", () => {
  const parser = createParser();
  for (const [target, type] of [
    ["[a]", "assignment_array_pattern"],
    ["{ a }", "assignment_object_pattern"],
  ]) {
    const source = `x = ${`${target} = `.repeat(40)}b;`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(root.descendantsOfType(type).length, 40, source);
    assert.deepEqual(root.descendantsOfType(["array", "object"]), [], source);
  }
});

test("a pattern can be nested 256 levels deep and hold 65 arrow functions with return types", () => {
  const parser = createParser();
  for (const [source, type] of [
    [`${"[".repeat(256)}a${"]".repeat(256)} = b;`, "assignment_array_pattern"],
    [`${"[".repeat(257)}a${"]".repeat(257)} = b;`, "array"],
    [`[${"a = (b): T => c, ".repeat(65)}d] = e;`, "assignment_array_pattern"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const assignment = root.namedChild(0)?.namedChild(0);
    assert.equal(assignment?.childForFieldName("left")?.type, type, source);
  }
});

test("each level of nested parentheses follows its own arrow", () => {
  const parser = createParser();
  for (const [source, ...expected] of [
    ["class C { x = a < ([b]); }"],
    ["class C { x = a ? (b) : ([]); }"],
    ["class C { x = f<T>({ a, ...b ? (c) : ({}) }); }"],
    ["class C { [class { @d({ a, ...{} }) b = c }] = 1 }"],
    ["x = await (class { a = b ? (c) : ([]) });"],
    ["x = async (a = ({}));"],
    ["x = <T>(a = ({}));"],
    ["x = async (a = <T>(b = ({}))) => 1;", "(a = <T>(b = ({})))"],
    [
      "async function f() { x = (a = b < ({})) => a < ({}); }",
      "(a = b < ({}))",
    ],
    ["x = <T>(a = b ? (c): (d) => T => e : f);", "(c)"],
    [
      "x = (a = (b = (c = {}) => 1) => 1) => 1;",
      "(a = (b = (c = {}) => 1) => 1)",
      "(b = (c = {}) => 1)",
      "(c = {})",
    ],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType("arrow_function")
        .map((node) => node.childForFieldName("parameters")?.text),
      expected,
      source,
    );
  }
  for (const [open, close] of [
    ["(a = ", ")"],
    ["(a = ", ") => 1"],
    ["b < (", ")"],
    ["b ? (c) : (", ")"],
    ["{ a: (", ") }"],
  ]) {
    const source = `class C { x = ${open.repeat(40)}{}${close.repeat(40)} }`;
    assert.equal(parser.parse(source).rootNode.hasError, false, open);
  }
});
