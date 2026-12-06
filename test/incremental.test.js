import assert from "node:assert/strict";
import test from "node:test";
import { createParser, replace, snapshot } from "./support/parser.js";

for (const { name, source, before, after } of [
  {
    name: "nested type arguments recover after restoring the outer closing bracket",
    source: "type X = F<G<T>>;",
    before: ">>;",
    after: ">;",
  },
  {
    name: "a declaration recovers after restoring the annotated type",
    source: "const x: T = y;",
    before: ": T",
    after: ":",
  },
]) {
  test(name, () => {
    const parser = createParser();
    let tree = parser.parse(source);
    assert.equal(tree.rootNode.hasError, false);
    const broken = replace(tree, source, before, after);
    tree = parser.parse(broken, tree);
    assert.equal(tree.rootNode.hasError, true);
    assert.deepEqual(
      snapshot(parser.parse(broken).rootNode),
      snapshot(createParser().parse(broken).rootNode),
    );
    assert.equal(replace(tree, broken, after, before), source);
    tree = parser.parse(source, tree);
    assert.equal(tree.rootNode.hasError, false);
    assert.deepEqual(
      snapshot(tree.rootNode),
      snapshot(createParser().parse(source).rootNode),
    );
  });
}

test("changing async restores the enclosing await context across an edit", () => {
  const parser = createParser();
  const source = "const f = (x) => await(x); await(x);";
  let tree = parser.parse(source);
  assert.equal(tree.rootNode.hasError, false);
  assert.deepEqual(
    tree.rootNode
      .descendantsOfType("await_expression")
      .map((n) => n.startIndex),
    [27],
  );
  const edited = replace(tree, source, "= (x)", "= async (x)");
  tree = parser.parse(edited, tree);
  assert.equal(tree.rootNode.hasError, false);
  assert.deepEqual(
    tree.rootNode
      .descendantsOfType("await_expression")
      .map((n) => n.startIndex),
    [23, 33],
  );
  assert.deepEqual(
    snapshot(tree.rootNode),
    snapshot(createParser().parse(edited).rootNode),
  );
});

test("edits to types, generic calls and async context match fresh parses at each step", () => {
  const alternatives = [
    ["= (x", "= async (x"],
    [": A", ": Result<A>"],
    ["pick<B>", "pick<C<D>>"],
    ["fn(value);", "fn(await(value));"],
  ];
  let source = "const fn = (x: A) => pick<B>(await(x));\nfn(value);";
  const parser = createParser();
  let tree = parser.parse(source);
  let seed = 1;
  for (let step = 0; step < 16; step++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const [first, second] = alternatives[(seed >>> 16) % alternatives.length];
    const [before, after] = source.includes(first)
      ? [first, second]
      : [second, first];
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    assert.equal(tree.rootNode.hasError, false, source);
    assert.deepEqual(
      snapshot(tree.rootNode),
      snapshot(createParser().parse(source).rootNode),
      `step ${step + 1}: ${source}`,
    );
  }
});

test("a line break inside a comment separates a type alias from an array expression", () => {
  const parser = createParser();
  let source = "type Selected = T/* */[K];";
  let tree = parser.parse(source);
  for (const [before, after] of [
    ["/* */", "/*\n*/"],
    ["/*\n*/", "/* */"],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false);
    const value = root.namedChild(0)?.childForFieldName("value");
    const statements = root.namedChildren.filter(
      (node) => node.type !== "comment",
    );
    if (after.includes("\n")) {
      assert.deepEqual(
        statements.map((node) => node.type),
        ["type_alias_declaration", "expression_statement"],
      );
      assert.equal(value?.text, "T");
      assert.equal(
        statements[1].childForFieldName("expression")?.type,
        "array",
      );
    } else {
      assert.equal(statements.length, 1);
      assert.equal(value?.type, "indexed_access_type");
      assert.equal(value.childForFieldName("index")?.text, "K");
    }
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

test("editing the operator after a comment preserves the boundary of a bare instantiation", () => {
  const parser = createParser();
  let source = "const value = f<T> /*note*/ ?? fallback;";
  let tree = parser.parse(source);
  for (const { before, after, hasInstantiation } of [
    { before: "note", after: "a\ncomment", hasInstantiation: true },
    { before: "??", after: "+", hasInstantiation: false },
    { before: "+", after: "??", hasInstantiation: true },
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false, source);
    const spans = root
      .descendantsOfType("instantiation_expression")
      .map((node) => [node.startIndex, node.endIndex, node.text]);
    assert.deepEqual(spans, hasInstantiation ? [[14, 18, "f<T>"]] : []);
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});
