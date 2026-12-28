import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "./support/parser.js";

function point(source, index) {
  const lines = source.slice(0, index).split("\n");
  return { row: lines.length - 1, column: lines.at(-1).length };
}

function replace(tree, source, before, after) {
  const startIndex = source.indexOf(before);
  assert.notEqual(startIndex, -1, before);
  const oldEndIndex = startIndex + before.length;
  const newEndIndex = startIndex + after.length;
  const next = source.slice(0, startIndex) + after + source.slice(oldEndIndex);
  tree.edit({
    startIndex,
    oldEndIndex,
    newEndIndex,
    startPosition: point(source, startIndex),
    oldEndPosition: point(source, oldEndIndex),
    newEndPosition: point(next, newEndIndex),
  });
  return next;
}

function snapshot(node) {
  return [
    node.type,
    node.isNamed,
    node.isMissing,
    node.startIndex,
    node.endIndex,
    node.startPosition,
    node.endPosition,
    node.children.map((child, index) => [
      node.fieldNameForChild(index),
      snapshot(child),
    ]),
  ];
}

for (const { name, source, before, after } of [
  {
    name: "removing the line break before a semicolon leaves throw without an argument",
    source: "throw\n;",
    before: "\n",
    after: " ",
  },
  {
    name: "replacing export with declare removes the second decorator position",
    source: "@a export @b class D {}",
    before: "export",
    after: "declare",
  },
  {
    name: "a decorated anonymous function requires default after export",
    source: "@a export default @b function() {}",
    before: "export default",
    after: "export",
  },
  {
    name: "a comment line break ends a public modifier after a decorator",
    source: "@x public /* gap */ class D {}",
    before: "/* gap */",
    after: "/*\n*/",
  },
  {
    name: "making the enclosing function async changes await in a parameter decorator",
    source: "function outer(){ async function f(@d(await) x) {} }",
    before: "function outer",
    after: "async function outer",
  },
  {
    name: "making the decorated function a generator changes yield in its parameter decorator",
    source: "function* g(){ function f(@d(yield => 0) x) {} }",
    before: "function f",
    after: "function* f",
  },
  {
    name: "exporting an ambient class changes await in a method parameter decorator",
    source: "declare class C { m(@d(await) x): void; }",
    before: "declare",
    after: "export declare",
  },
  {
    name: "unescaping a substitution after an invalid escape changes the template type",
    source: `type T = \`\\1\\\${string}\`;`,
    before: "\\$",
    after: "$",
  },
  {
    name: "a substitution before an invalid escape changes a template type argument",
    source: "f<`a\\x`>(v);",
    before: "a",
    after: `\${T}`,
  },
  {
    name: "removing the binding after a reserved property name cannot create a shorthand",
    source: "const {break: value} = obj;",
    before: "break: value",
    after: "break",
  },
  {
    name: "a quoted specifier stops before the rest of the expression",
    source: "import x from mod + suffix;",
    before: "mod",
    after: "'mod'",
  },
  {
    name: "a line break detaches export attributes from the module specifier",
    source: "export * from import<T> with {type: mode};",
    before: "> with",
    after: ">\nwith",
  },
  {
    name: "the second from in a type-only import requires a module specifier",
    source: "import type from from(x);",
    before: "from(x)",
    after: "from()",
  },
  {
    name: "removing the type arguments leaves a bare import in an implements clause",
    source: "class C implements import<T> {}",
    before: "import<T>",
    after: "import",
  },
  {
    name: "joining the field after a member named static repeats the modifier",
    source: "class C { static static\nx; }",
    before: "static\nx",
    after: "static x",
  },
  {
    name: "removing type parameters exposes a decorator at the start of a function type",
    source: "type F = <T>(@d x) => void;",
    before: "<T>(",
    after: "(",
  },
  {
    name: "removing a semicolon lets escaped from continue a named export across a line break",
    source: String.raw`export {x};
fr\u006fm;`,
    before: "};",
    after: "}",
  },
  {
    name: "a function return type turns the escaped parameter is into a predicate keyword",
    source: String.raw`type P = asserts \u0069s;`,
    before: "= asserts",
    after: "= () => asserts",
  },
  {
    name: "removing the optional marker turns a method named new into a construct signature",
    source: String.raw`type X = { \u006eew?(): T };`,
    before: "?(",
    after: "(",
  },
  {
    name: "an escaped identifier crosses the TypeScript Unicode version boundary",
    source: String.raw`const \u{2EBF0} = 1;`,
    before: "2EBF0",
    after: "105C0",
  },
  {
    name: "removing a declaration makes escaped yield an invalid operator before of",
    source: String.raw`for (let \u0079ield of xs);`,
    before: "let \\u0079ield",
    after: "\\u0079ield",
  },
  {
    name: "an escaped this parameter cannot become a this expression",
    source: String.raw`(\u0074his) => 1;`,
    before: ") => 1",
    after: ")",
  },
  {
    name: "an async enclosing function changes the legality of a type parameter",
    source: "function f() { type R<T, await> = T; }",
    before: "function f",
    after: "async function f",
  },
  {
    name: "a line break turns postfix increment and addition into an invalid prefix update",
    source: "1+++value;",
    before: "1",
    after: "1\n",
  },
  {
    name: "a line break inside a comment separates async from a let arrow",
    source: "async /*\n*/ let => 1;",
    before: "/*\n*/",
    after: "/**/",
  },
  {
    name: "removing a qualifier turns implements into a new heritage clause",
    source: "interface I extends ns.implements<T> {}",
    before: "ns.implements",
    after: "implements",
  },
  {
    name: "an async function disallows the shorthand await",
    source: "function f() { const result = {await}; }",
    before: "function f",
    after: "async function f",
  },
  {
    name: "changing the loop operator rechecks a bare yield",
    source: "for (yield in items);",
    before: " in ",
    after: " of ",
  },
  {
    name: "changing this to a parameter name limits a predicate to a return type",
    source: "type P = this is T;",
    before: "this",
    after: "value",
  },
  {
    name: "an empty index signature cannot become an empty computed method",
    source: "class C { []: T; }",
    before: "[]: T;",
    after: "[]() {}",
  },
  {
    name: "removing the second operand of a const union leaves the assertion incomplete",
    source: "<const | T>x;",
    before: "| T>",
    after: "| >",
  },
  {
    name: "restoring a block comment closer before a nested generic type",
    source: "/*note*/ type T = A<B<C>>;",
    before: "note*/",
    after: "note*",
  },
  {
    name: "removing and restoring the module specifier of a conditional import",
    source: 'if (ok) import x from "m"; else fallback();',
    before: 'from "m";',
    after: "from ;",
  },
  {
    name: "restoring the attribute type separates it from the ambient module body",
    source: 'declare module "*" with { type: "css" } { export default sheet; }',
    before: 'type: "css"',
    after: "type:",
  },
  {
    name: "changing a reserved word inside nested parentheses rechecks the type argument",
    source: "type R = F<((/* gap */ function))>;",
    before: "function",
    after: "break",
  },
  {
    name: "removing and restoring the quotes around a constructor field reclassifies its name",
    source: 'class C { "constructor" = 1; }',
    before: '"constructor"',
    after: "constructor",
  },
  {
    name: "editing a quoted constructor name switches the body into and out of async context",
    source: String.raw`class C { async "\u0063onstructor"() { await; } }`,
    before: String.raw`\u0063`,
    after: String.raw`\u0064`,
  },
  {
    name: "removing declare invalidates a bare computed await name",
    source: "declare class C { [await]: T } await(z);",
    before: "declare class",
    after: "class",
  },
  {
    name: "removing and restoring a field initializer keeps await scoped to its value",
    source:
      "async function f() { class C { x = await; [await(k)] = await(v); } await(z); }",
    before: "x = await;",
    after: "x = ;",
  },
  {
    name: "adding a line break after a bare async parameter invalidates the arrow",
    source: "x = async b /* gap */ => d;",
    before: "/* gap */",
    after: "/*\ngap */",
  },
  {
    name: "restoring a call cut off at the last opening angle rechecks the outer type arguments",
    source: "f<G<H<T>>>(x);",
    before: "H<T>>>(x);",
    after: "H<",
  },
  {
    name: "restoring a generic function type after adjacent opening angles restores the call",
    source: "f<<T>(x: T) => T>(v);",
    before: "T>",
    after: "<T>",
  },
  {
    name: "restoring a closing class bracket and slash recovers the Unicode pattern",
    source: "const r = /[a/[b/[c]/u;",
    before: "[c]/u;",
    after: "[c",
  },
  {
    name: "nested type arguments recover after restoring the outer closing bracket",
    source: "type X = F<G<T>>;",
    before: ">>;",
    after: ">;",
  },
  {
    name: "an escaped name ends in the same place after restoring its initializer",
    source: String.raw`let \u0062c = x;`,
    before: "=",
    after: "|",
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
      snapshot(tree.rootNode),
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

for (const { name, source, before, after, type, text } of [
  {
    name: "arguments on the next line extend a sequence behind new with type arguments",
    source: "new C<T>, f\n;",
    before: ";",
    after: "(x);",
    type: "call_expression",
    text: "f\n(x)",
  },
  {
    name: "brackets behind a space extend the type asserted for new with type arguments",
    source: "new C<T> as U ;",
    before: ";",
    after: "[];",
    type: "array_type",
    text: "U []",
  },
  {
    name: "a property on the next line extends a name in parentheses that can be a modifier",
    source: "(static\n);",
    before: ")",
    after: "[x])",
    type: "member_expression",
    text: "static\n[x]",
  },
]) {
  test(name, () => {
    const parser = createParser();
    let tree = parser.parse(source);
    assert.equal(tree.rootNode.hasError, false);
    const edited = replace(tree, source, before, after);
    tree = parser.parse(edited, tree);
    assert.equal(tree.rootNode.hasError, false);
    assert.equal(tree.rootNode.descendantsOfType(type)[0]?.text, text);
    assert.deepEqual(
      snapshot(tree.rootNode),
      snapshot(createParser().parse(edited).rootNode),
    );
  });
}

test("editing of switches between an expression, an empty list and initialized bindings", () => {
  const parser = createParser();
  let source = "for (using of items);";
  let tree = parser.parse(source);
  assert.equal(tree.rootNode.hasError, false);
  for (const [before, after, left] of [
    ["using", "await using", ["await", "using"]],
    ["of items", "of of items", ["await", "using", "of"]],
    [
      "of of",
      "of = a ?? b || c, x of",
      ["await", "using", "of = a ?? b || c", ",", "x"],
    ],
    ["await using of = a ?? b || c, x", "using", ["using"]],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
    const loop = root.firstNamedChild;
    assert.deepEqual(
      loop?.childrenForFieldName("left").map((node) => node.text),
      left,
      source,
    );
    assert.equal(loop?.childForFieldName("right")?.text, "items", source);
  }
});

test("an edit moves in between the loop header and a nested arrow body", () => {
  const parser = createParser();
  let source = "for (x => x in obj);";
  let tree = parser.parse(source);
  assert.equal(tree.rootNode.hasError, false);
  for (const [before, after, kind, body] of [
    ["x in obj", "(x in obj) of items", "for_of_statement", "(x in obj)"],
    ["(x in obj) of items", "x in obj", "for_in_statement", "x"],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
    const loop = root.firstNamedChild;
    assert.equal(loop?.type, kind, source);
    const arrow = loop?.childForFieldName("left");
    assert.equal(arrow?.childForFieldName("body")?.text, body, source);
  }
});

test("the next declaration determines whether static crosses the line break", () => {
  const parser = createParser();
  let source = "static\ntype;";
  let tree = parser.parse(source);
  for (const [before, after, owner] of [
    ["type;", "type T = U;", "type_alias_declaration"],
    ["type T = U;", "declare const x: T;", "ambient_declaration"],
    ["declare const x: T;", "declare x;", "expression_statement"],
    ["declare x;", "interface I {}", "interface_declaration"],
    ["interface I {}", "type;", "expression_statement"],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false, source);
    const statement = root.firstNamedChild;
    assert.equal(statement?.type, owner, source);
    const modifier = owner !== "expression_statement";
    assert.equal(
      statement?.firstChild?.type,
      modifier ? "static" : "identifier",
    );
    assert.equal(statement?.firstChild?.text, "static");
    if (modifier) assert.equal(statement?.text, source);
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

test("editing a binding reclassifies source as an import phase or a default name", () => {
  const parser = createParser();
  let source = 'import source from "m";';
  let tree = parser.parse(source);
  for (const [before, after, phase, binding] of [
    ['"m"', 'from "m"', "source", "from"],
    ['from "m"', '"m"', undefined, "source"],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false, source);
    const declaration = root.descendantsOfType("import_declaration")[0];
    assert.equal(declaration.childForFieldName("phase")?.type, phase, source);
    assert.equal(
      declaration.childForFieldName("clause")?.text,
      binding,
      source,
    );
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

test("editing a property changes a pattern into a literal and back without losing the shorthand default", () => {
  const parser = createParser();
  let source = "({x = 0, p: a} = y);";
  let tree = parser.parse(source);
  for (const [before, after, expected] of [
    ["p: a", "p: a + b", "object"],
    ["p: a + b", "p: a", "assignment_object_pattern"],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false, source);
    const assignment = root.descendantsOfType("assignment_expression")[0];
    assert.equal(assignment.childForFieldName("left")?.type, expected);
    assert.equal(
      root.descendantsOfType("shorthand_assignment_pattern")[0]?.text,
      "x = 0",
    );
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

test("an edit in an array literal reuses the unchanged elements on both sides", () => {
  const parser = createParser();
  const elements = Array.from({ length: 100 }, (_, index) => `[${index}, a]`);
  const source = `x = [${elements.join(", ")}];`;
  const original = parser.parse(source);
  const next = replace(original, source, "[50, a]", "[50, b]");
  const edited = parser.parse(next, original);
  const before = original.rootNode.descendantsOfType("array");
  const after = edited.rootNode.descendantsOfType("array");
  for (const index of [10, 90])
    assert.equal(after[index]?.id, before[index]?.id, `element ${index}`);
  assert.deepEqual(
    snapshot(edited.rootNode),
    snapshot(createParser().parse(next).rootNode),
  );
});

test("editing a static setter into a method moves the parameter under formal_parameters", () => {
  const parser = createParser();
  let source = "class C { static set value(x: T) {} }";
  let tree = parser.parse(source);
  for (const [before, after, isStatic, isSetter] of [
    ["static set", "set", false, true],
    ["set value", "value", false, false],
    ["value", "static set value", true, true],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false, source);
    const method = root.descendantsOfType("method_definition")[0];
    assert.equal(
      method.parent?.type,
      isStatic ? "static_method" : "class_body",
    );
    assert.equal(
      method.childForFieldName(isSetter ? "parameter" : "parameters")?.text,
      isSetter ? "x: T" : "(x: T)",
    );
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

test("declare and export change await in a computed name but not after the class", () => {
  const parser = createParser();
  let source = "class C { [await(k)]: T } await(z);";
  let tree = parser.parse(source);
  for (const [before, after, expected] of [
    ["class C", "declare class C", "call_expression"],
    ["declare", "export declare", "await_expression"],
    ["export declare", "declare", "call_expression"],
    ["declare class", "class", "await_expression"],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false, source);
    const name = root.descendantsOfType("computed_property_name")[0];
    assert.equal(name.namedChild(0)?.type, expected, source);
    assert.equal(
      root.lastNamedChild?.childForFieldName("expression")?.type,
      "await_expression",
      source,
    );
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

test("adding and removing async changes a parameter default and restores the module context", () => {
  const parser = createParser();
  let source = "const f = (x = g<await[]>(v)) => x; g<await[]>(v);";
  let tree = parser.parse(source);
  for (const { before, after, genericCalls } of [
    { before: "= (x", after: "= async (x", genericCalls: 0 },
    { before: "= async (x", after: "= (x", genericCalls: 1 },
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false);
    assert.equal(
      root.descendantsOfType("call_expression").length,
      genericCalls,
    );
    assert.equal(
      root.descendantsOfType("await_expression").length,
      2 - genericCalls,
    );
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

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

test("moving async among the modifiers of a function changes only its own await context", () => {
  const parser = createParser();
  let source =
    "async public function f() { await(x); } function g() { await(x); }";
  let tree = parser.parse(source);
  for (const { before, after, operators } of [
    { before: "async public", after: "public", operators: 0 },
    { before: "public", after: "async export", operators: 1 },
    { before: "async export", after: "async\nexport", operators: 0 },
    { before: "async\nexport", after: "export async", operators: 1 },
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("await_expression").length,
      operators,
      source,
    );
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
      source,
    );
  }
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

test("a comment line break moves the throw argument into a separate statement", () => {
  const parser = createParser();
  let source = "throw /* */ (x);";
  let tree = parser.parse(source);
  for (const [before, after] of [
    ["/* */", "/*\n*/"],
    ["/*\n*/", "/* */"],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false);
    const statement = root.firstNamedChild;
    assert.equal(statement?.type, "throw_statement");
    const argument = statement?.childForFieldName("argument");
    if (after.includes("\n")) {
      assert.equal(argument, null);
      assert.equal(root.lastNamedChild?.type, "expression_statement");
      assert.equal(root.lastNamedChild?.text, "(x);");
    } else {
      assert.equal(argument?.text, "(x)");
      assert.equal(root.namedChildCount, 1);
    }
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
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

test("repairing an unclosed class leaves the next declaration's regexp intact", () => {
  const parser = createParser();
  const after = "const after = /[x]/u;";
  let source = `const before = 0; const r = /[/[/[]/;\n${after}`;
  let tree = parser.parse(source);
  assert.equal(tree.rootNode.hasError, false);
  for (const [before, replacement, error] of [
    ["[]/;", "[;", true],
    ["[;", "[];", true],
    ["[];", "[]/;", false],
  ]) {
    source = replace(tree, source, before, replacement);
    tree = parser.parse(source, tree);
    const fresh = createParser().parse(source);
    for (const root of [tree.rootNode, fresh.rootNode]) {
      assert.equal(root.hasError, error, source);
      assert.equal(root.type, "source_file");
      assert.equal(root.firstNamedChild?.text, "const before = 0;");
      const next = root.lastNamedChild;
      assert.equal(next?.type, "lexical_declaration");
      assert.equal(next?.text, after);
      assert.equal(next?.descendantsOfType("regex_literal")[0]?.text, "/[x]/u");
    }
    if (!error)
      assert.deepEqual(snapshot(tree.rootNode), snapshot(fresh.rootNode));
  }
});

test("closing angles turn the inner comparisons into type arguments first", () => {
  const parser = createParser();
  let source = "a < b /* < */ < c.d < f<T(x); g<U>(y);";
  let tree = parser.parse(source);
  for (const [before, after, comparisons, lists] of [
    ["T(", "T>(", 3, 2],
    ["T>(", "T>>(", 2, 3],
    ["T>>(", "T>>>>(", 0, 5],
    ["T>>>>(", "T(", 4, 1],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    const root = tree.rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("binary_expression").length,
      comparisons,
    );
    assert.equal(root.descendantsOfType("type_arguments").length, lists);
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

test("edits across the closing angle commit or release expression type arguments", () => {
  const parser = createParser();
  let source = "const v = (f<A, B.C> /* */ x);";
  let tree = parser.parse(source);
  assert.equal(tree.rootNode.hasError, false);
  for (const [before, after, hasError] of [
    ["/* */", "/*\n*/", true],
    ["B.C", "B + C", false],
    ["B + C", "B.C", true],
    ["/*\n*/", "/* */", false],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    assert.equal(tree.rootNode.hasError, hasError, source);
    assert.deepEqual(
      snapshot(tree.rootNode),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

test("removing the last type argument preserves the angles until they are deleted", () => {
  const parser = createParser();
  let source = "f<G<>>(x);";
  let tree = parser.parse(source);
  for (const { before, after, expected } of [
    { before: "<G<>>", after: "<>", expected: "<>" },
    { before: "<>", after: "", expected: undefined },
    { before: "f(", after: "f<T>(", expected: "<T>" },
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    assert.equal(tree.rootNode.hasError, false, source);
    const call = tree.rootNode.descendantsOfType("call_expression")[0];
    assert.equal(call.childForFieldName("type_arguments")?.text, expected);
    assert.deepEqual(
      snapshot(tree.rootNode),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

test("inserting the token that decides an earlier reading replaces the reading of the broken source", () => {
  for (const { broken, position, token, type } of [
    {
      broken: "x = async (a)  \nb;",
      position: 15,
      token: "=>",
      type: "arrow_function",
    },
    {
      broken: "x = <T>(a)  \nb;",
      position: 12,
      token: "=>",
      type: "arrow_function",
    },
    {
      broken: "x = async <T>(a)  \nb;",
      position: 18,
      token: "=>",
      type: "arrow_function",
    },
    {
      broken: "x = async (a) / b;",
      position: 14,
      token: "=> c",
      type: "arrow_function",
    },
    {
      broken: "x = f<a, infer.>;",
      position: 15,
      token: "U",
      type: "instantiation_expression",
    },
    {
      broken: "let x: (a = new Map<T, U()) => b;",
      position: 24,
      token: ">",
      type: "type_arguments",
    },
    {
      broken: "x = a < b  (c);",
      position: 10,
      token: ">",
      type: "type_arguments",
    },
    {
      broken: "({a}\nof);",
      position: 5,
      token: ".",
      type: "member_expression",
    },
    {
      broken: "f([a]\nof);",
      position: 6,
      token: ".",
      type: "member_expression",
    },
  ]) {
    const parser = createParser();
    const source = broken.slice(0, position) + token + broken.slice(position);
    const tree = parser.parse(broken);
    tree.edit({
      startIndex: position,
      oldEndIndex: position,
      newEndIndex: position + token.length,
      startPosition: { row: 0, column: position },
      oldEndPosition: { row: 0, column: position },
      newEndPosition: { row: 0, column: position + token.length },
    });
    const root = parser.parse(source, tree).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(root.descendantsOfType(type).length, 1, source);
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(source).rootNode),
      source,
    );
  }
});

test("editing the token after a space, a line break or comments changes the reading of the text before it", () => {
  for (const [source, before, after] of [
    ["a\n; b;", ";", ":"],
    ["(a, b)\n;", ";", "=> c;"],
    ["using\n/ x;", "/", ";"],
    ["const\nx = 1;", "x = 1", "enum A {}"],
    ["interface I { const\nx }", "x", "enum"],
    ["interface I { readonly\nx }", "x", "= 1"],
    ["interface I { readonly//\nget a(): T }", "//\n", "/**/"],
    ["f//\nx;", "x", "<x"],
    ["x //\n(b);", "(", "= ("],
    ["var type//\n 1;", " 1", "= 1"],
    ["var type/*\n*//**//**/ 1;", " 1", "= 1"],
    ["let [] = a// c\n// d\nb;", "b", "[b]"],
    ["class C { static//\n; }", ";", "void;"],
    ["class C { get//\n() {} }", "()", "a()"],
    ["class C { get /* c */ //\n a() {} }", "a()", "()"],
    ["let x: T //\n[a];", "[a]", "| a"],
    ["type T = A//\n{ b }", "{ b }", "& { b }"],
    ["x = <readonly const >a;", ">", "T>() => "],
    ["x = <readonly export >a;", ">", "T>() => "],
    ["x = <readonly in >a;", ">", "T>() => "],
    ["x = [a, { b }] //\n;", ";", "= c;"],
    ["f([a, { b }]/**/ = c);", "=", "+"],
    ["[[a]/**/, b] = c;", ", b", "+ b"],
    ["x = a ? (b): T => (c)\n: U => d;", ": U => d", ""],
    ["x = a ? (b): T => { c } /**/;", ";", ": d;"],
    ["x = a ? <V>(b): T => (c) /**/ : U => d;", ": U => d", ": d"],
    ["x = a ? async (b): T => c //\n;", ";", ": d;"],
    ["x = a ? <V[]>(b) : T => (c): U => d;", "V[]", "V"],
    ["x = a ? async <V>(b): T => (c) : U => d;", "V", ""],
  ]) {
    const parser = createParser();
    const tree = parser.parse(source);
    assert.equal(tree.rootNode.hasError, false, source);
    const edited = replace(tree, source, before, after);
    const root = parser.parse(edited, tree).rootNode;
    assert.equal(root.hasError, false, edited);
    assert.deepEqual(
      snapshot(root),
      snapshot(createParser().parse(edited).rootNode),
      edited,
    );
  }
});

test("deleting the branches of a conditional type constrains the inferred type it checked", () => {
  const parser = createParser();
  let source = "type X = infer R extends B ? 1 : 2;";
  let tree = parser.parse(source);
  for (const [before, after, hasError] of [
    [" 2", "", true],
    [" :", "", true],
    ["? 1", "", false],
    [";", "? 1 : 2;", false],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    assert.equal(tree.rootNode.hasError, hasError, source);
    assert.deepEqual(
      snapshot(tree.rootNode),
      snapshot(createParser().parse(source).rootNode),
      source,
    );
  }
});

test("typing and deleting every character reaches the tree of a fresh parse", () => {
  const rest = "\nfoo(bar);";
  for (const text of [
    "x = async (a): Promise<b> => { await y; };",
    "x = async <T>(a: T) => <U>(b) => <V>a;",
    "x = y ? (a) : b => c;",
    "x = a<b, c>(d) < e;",
    "type A = infer B extends C ? D : infer E extends F;",
    "type A = ((a: b) => c) | [d?: e, ...f: g[]];",
    "let x: (a = new Map<T, U>()) => typeof b.c<d>;",
    "export default abstract class A { static async *b() {} }",
  ]) {
    const parser = createParser();
    let typed = "";
    let tree = parser.parse(rest);
    const prefixes = Array.from(text, (_, index) => text.slice(0, index));
    for (const prefix of [...prefixes, text, ...prefixes.toReversed()]) {
      const startIndex = Math.min(typed.length, prefix.length);
      tree.edit({
        startIndex,
        oldEndIndex: typed.length,
        newEndIndex: prefix.length,
        startPosition: { row: 0, column: startIndex },
        oldEndPosition: { row: 0, column: typed.length },
        newEndPosition: { row: 0, column: prefix.length },
      });
      typed = prefix;
      const source = prefix + rest;
      tree = parser.parse(source, tree);
      const fresh = createParser().parse(source).rootNode;
      assert.equal(tree.rootNode.hasError, fresh.hasError, source);
      if (!fresh.hasError)
        assert.deepEqual(snapshot(tree.rootNode), snapshot(fresh), source);
    }
  }
});

test("a parse resumed after an interruption gives fields to list elements and none to separators", () => {
  const parser = createParser();
  const elementLimit = 60;
  const lastInterruptions = 6;
  for (const { type, first, field, open, element, separator, close } of [
    {
      type: "binary_digits",
      first: "group",
      field: "group",
      open: "0b",
      element: "1",
      separator: "_",
      close: ";",
    },
    {
      type: "decimal_digits",
      first: "group",
      field: "group",
      open: "",
      element: "1",
      separator: "_",
      close: ";",
    },
    {
      type: "regex_class_intersection",
      first: "left",
      field: "right",
      open: "/[",
      element: "a",
      separator: "&&",
      close: "]/v;",
    },
    {
      type: "regex_class_subtraction",
      first: "left",
      field: "right",
      open: "/[",
      element: "a",
      separator: "--",
      close: "]/v;",
    },
    {
      type: "regex_reg_exp_identifier_name",
      first: null,
      field: null,
      open: "/(?<",
      element: "\\u0061",
      separator: "b",
      close: ">c)/;",
    },
    {
      type: "regex_reg_exp_identifier_name",
      first: null,
      field: null,
      open: "/(?<",
      element: "\\u0061",
      separator: "b",
      close: ">c)/u;",
    },
    {
      type: "class_declaration",
      first: "heritage",
      field: "heritage",
      open: "class C extends ",
      element: "a()",
      separator: ",",
      close: " {}",
    },
    {
      type: "class_declaration",
      first: "implements",
      field: "implements",
      open: "class C implements ",
      element: "T",
      separator: ",",
      close: " {}",
    },
    {
      type: "interface_declaration",
      first: "extends",
      field: "extends",
      open: "interface I extends ",
      element: "T",
      separator: ",",
      close: " {}",
    },
    {
      type: "method_signature",
      first: "parameter",
      field: "parameter",
      open: "interface I { get a(",
      element: "b",
      separator: ",",
      close: "): T }",
    },
    {
      type: "method_definition",
      first: "parameter",
      field: "parameter",
      open: "async () => ({ set a(",
      element: "...b",
      separator: ",",
      close: ") {} });",
    },
  ]) {
    for (let count = 2; count <= elementLimit; count++) {
      const list = Array(count).fill(element).join(separator);
      const source = open + list + close;
      const expected = Array.from({ length: 2 * count - 1 }, (_, index) =>
        index % 2 ? [separator, null] : [element, index ? field : first],
      );
      const contents = (tree) => {
        const [owner] = tree.rootNode.descendantsOfType(type);
        return owner.children.flatMap((child, index) =>
          child.startIndex >= open.length &&
          child.endIndex <= open.length + list.length
            ? [[child.text, owner.fieldNameForChild(index) ?? null]]
            : [],
        );
      };
      let calls = 0;
      parser.parse(source, null, {
        progressCallback: () => {
          calls += 1;
          return false;
        },
      });
      for (
        let allowed = Math.max(0, calls - lastInterruptions);
        allowed < calls;
        allowed++
      ) {
        let remaining = allowed;
        const interrupted = parser.parse(source, null, {
          progressCallback: () => remaining-- <= 0,
        });
        const position = `${source} interrupted at call ${allowed + 1} of ${calls}`;
        assert.equal(interrupted, null, position);
        const resumed = parser.parse(source);
        assert.deepEqual(contents(resumed), expected, position);
        const edited = replace(resumed, source, close, `${close}\nlast;`);
        assert.deepEqual(
          contents(parser.parse(edited, resumed)),
          expected,
          `reused ${position}`,
        );
      }
    }
  }
});

test("a rest marker restores a tuple label after edits to an invalid type argument", () => {
  const parser = createParser();
  let source = "f<A, [#x /*g*/? /*q*/ : U]>(x);";
  let tree = parser.parse(source);
  assert.equal(tree.rootNode.hasError, true);
  source = replace(tree, source, "? /*q*/ : U", ": U");
  tree = parser.parse(source, tree);
  assert.equal(tree.rootNode.hasError, true);
  source = replace(tree, source, "#x", "...#x");
  tree = parser.parse(source, tree);
  assert.equal(tree.rootNode.hasError, false);
  const member = tree.rootNode.descendantsOfType("named_tuple_member")[0];
  assert.equal(member.childForFieldName("name")?.text, "#x");
  assert.deepEqual(
    snapshot(tree.rootNode),
    snapshot(createParser().parse(source).rootNode),
  );
});

test("editing a return type reassigns the arrow to a function type or an expression", () => {
  const parser = createParser();
  let source = "x = (b): ({p: T[]}) /* gap */ => d;";
  let tree = parser.parse(source);
  assert.equal(tree.rootNode.hasError, false);
  for (const [before, after, hasError] of [
    ["T[]", "T", true],
    ["=> d", "=> d => b", false],
    ["/* gap */", "/*\ngap */", false],
    ["=> d => b", "=> d", true],
    ["T", "T[]", false],
    ["/*\ngap */", "/* gap */", false],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    assert.equal(tree.rootNode.hasError, hasError, source);
    assert.deepEqual(
      snapshot(tree.rootNode),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});

test("changing the Unicode flag reclassifies the property and preserves template type substitution", () => {
  const parser = createParser();
  let source = `/\\p{Script=Greek}/u; type S<T> = \`\${T}\`;`;
  let tree = parser.parse(source);
  for (const [before, after] of [
    ["/u;", "/;"],
    ["/;", "/v;"],
    ["/v;", "/u;"],
  ]) {
    source = replace(tree, source, before, after);
    tree = parser.parse(source, tree);
    assert.equal(tree.rootNode.hasError, false);
    assert.deepEqual(
      snapshot(tree.rootNode),
      snapshot(createParser().parse(source).rootNode),
    );
  }
});
