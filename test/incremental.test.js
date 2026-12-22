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
    name: "a second static across export and a decorator repeats the modifier",
    source: "static export @x public class D {}",
    before: "public class",
    after: "static class",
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
    name: "an await reference in a generator default changes an earlier parameter decorator",
    source: "function* f(@d({await}) x = read(z)) {}",
    before: "read(z)",
    after: "await(z)",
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
    name: "starting an optional chain before a call invalidates a later private access",
    source: "x.a<T>().#p;",
    before: "x.a",
    after: "x?.a",
  },
  {
    name: "removing a non-null assertion makes a tagged template continue the chain",
    source: "x?.a!`t`.#p;",
    before: "a!",
    after: "a",
  },
  {
    name: "adding a line break after a dot separates the property from its object before in",
    source: "x = a.b in c;",
    before: ".b",
    after: ".\nb",
  },
  {
    name: "removing a comment line break puts the property and of on the same line",
    source: "for (using.\nx /*\n*/ of y);",
    before: "/*\n*/",
    after: "/**/",
  },
  {
    name: "a keyword property of an optional chain follows changes to the next comment",
    source: "x = a?.\nif /*\n*/ in c;",
    before: "/*\n*/",
    after: "/*a*/",
  },
  {
    name: "replacing an import type with a namespace rechecks its first qualifier",
    source: 'type T = import("m").\nX extends U ? Y : Z;',
    before: 'import("m")',
    after: "ns",
  },
  {
    name: "braces put an escaped modifier at the start of a statement list",
    source: String.raw`if (ok) \u0070ublic as T;`,
    before: String.raw`\u0070ublic as T;`,
    after: String.raw`{ \u0070ublic as T; }`,
  },
  {
    name: "removing the line break in a comment makes static precede in on the same line",
    source: "static /*\n*/ in obj;",
    before: "/*\n*/",
    after: "/**/",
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
    name: "a static parameter name becomes a repeated modifier across a decorator",
    source: "function f(static export @d static) {}",
    before: "@d static",
    after: "@d static x",
  },
  {
    name: "changing the pattern after export removes its parameter modifier role",
    source: "function f(export [x]) {}",
    before: "[x]",
    after: "{x}",
  },
  {
    name: "removing the second modifier leaves an object pattern directly after public",
    source: "(public readonly {a}) => 1;",
    before: "public readonly",
    after: "public",
  },
  {
    name: "a decorated parameter moves to the front of an arrow",
    source: "async (a, @d x) => 1;",
    before: "(a, @d",
    after: "(@d",
  },
  {
    name: "removing type parameters exposes a decorator at the start of a function type",
    source: "type F = <T>(@d x) => void;",
    before: "<T>(",
    after: "(",
  },
  {
    name: "a parenthesized modifier can introduce a parameter after editing as to satisfies",
    source: "(public as T);",
    before: " as ",
    after: " satisfies ",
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
    name: "an async function disallows the module shorthand await",
    source: "{ const result = {await}; }",
    before: "{ const",
    after: "async function f() { const",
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
    name: "a modified parameter cannot split a readonly modifier from its binding",
    source: "function f(readonly x) {}",
    before: "readonly x",
    after: "readonly\nx",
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
    name: "an await reference in a later field invalidates a bare computed await name",
    source: "class C { [await] = x; y = value; } await(z);",
    before: "y = value",
    after: "y = await",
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
    name: "removing the separator after readonly invalidates the next accessor",
    source: "interface I { readonly; /*\n*/ get value(): T }",
    before: "readonly;",
    after: "readonly",
  },
  {
    name: "an escaped predefined name becomes invalid when its qualification is removed",
    source: String.raw`let x: \u0061ny.T;`,
    before: ".T;",
    after: ";",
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
    name: "parenthesizing the shift operand commits to an incomplete generic function type",
    source: "f << T >> x;",
    before: "x",
    after: "(x)",
  },
  {
    name: "restoring a closing class bracket and slash recovers the Unicode pattern",
    source: "const r = /[a/[b/[c]/u;",
    before: "[c]/u;",
    after: "[c",
  },
  {
    name: "removing the operand of keyof cannot turn a generic call into comparisons",
    source: "f<keyof T>(x);",
    before: "keyof T",
    after: "keyof",
  },
  {
    name: "removing a line break after keyof attaches type arguments to a missing operand",
    source: "f<keyof/*\n*/<T>>(x);",
    before: "/*\n*/",
    after: "/**/",
  },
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
  {
    name: "editing the first variance modifier changes whether a generic arrow can start",
    source: "x = async <out T>(x: T) => x;",
    before: "out T",
    after: "in T",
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

test("editing a later initializer reclassifies await in an earlier computed name", () => {
  const parser = createParser();
  let source = "class C { [await(k)] = x; y = value; } await(z);";
  let tree = parser.parse(source);
  for (const [before, after, expected] of [
    ["value", "await(v)", "await_expression"],
    ["await(v)", "await #x", "call_expression"],
    ["await #x", "yield #x", "call_expression"],
    ["yield #x", "value", "call_expression"],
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
      assert.equal(root.namedChild(1)?.type, "expression_statement");
      assert.equal(root.namedChild(1)?.text, "(x);");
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

test("editing a constructor or its following line break rechecks the type argument decision", () => {
  const parser = createParser();
  let source = "const v = (f<new C()> /*\n*/ x);";
  let tree = parser.parse(source);
  assert.equal(tree.rootNode.hasError, false);
  for (const [before, after, hasError] of [
    ["new C()", "new C", true],
    ["/*\n*/", "/* */", false],
    ["/* */", "/*\n*/", true],
    ["new C", "new C()", false],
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

test("a rest marker restores a tuple label after edits to an invalid type argument", () => {
  const parser = createParser();
  let source = "f<A, [case /*g*/? /*q*/ : U]>(x);";
  let tree = parser.parse(source);
  assert.equal(tree.rootNode.hasError, true);
  source = replace(tree, source, "? /*q*/ : U", ": U");
  tree = parser.parse(source, tree);
  assert.equal(tree.rootNode.hasError, true);
  source = replace(tree, source, "case", "...case");
  tree = parser.parse(source, tree);
  assert.equal(tree.rootNode.hasError, false);
  const member = tree.rootNode.descendantsOfType("named_tuple_member")[0];
  assert.equal(member.childForFieldName("name")?.text, "case");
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
