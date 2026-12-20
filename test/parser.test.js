import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "./support/parser.js";

test("function declarations, default exports and expressions retain their function kind", () => {
  const parser = createParser();
  for (const [head, kind] of [
    ["function", "function"],
    ["async function", "async_function"],
    ["function*", "generator"],
    ["async function*", "async_generator"],
  ]) {
    for (const { source, type, name } of [
      {
        source: `${head} f<T>(): T {}`,
        type: `${kind}_declaration`,
        name: "f",
      },
      {
        source: `export default ${head}<T>(): T {}`,
        type: `${kind}_declaration`,
      },
      {
        source: `const fn = ${head} f<T>(): T {};`,
        type: `${kind}_expression`,
        name: "f",
      },
    ]) {
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const fn = root.descendantsOfType(type)[0];
      assert.ok(fn, source);
      assert.equal(fn.childForFieldName("name")?.text, name);
      assert.equal(fn.childForFieldName("type_parameters")?.text, "<T>");
      assert.equal(fn.childForFieldName("return_type")?.text, ": T");
    }
  }
});

test("iteration targets prefer patterns and retain other complete literals", () => {
  const parser = createParser();
  for (const [source, left, expected] of [
    ["for ([a + b] of y) {}", "[a + b]", "array"],
    ["for ([x = a + b] of y) {}", "[x = a + b]", "assignment_array_pattern"],
    ["for ({x = 0, p: a + b} in y) {}", "{x = 0, p: a + b}", "object"],
    [
      "for ({x = 0, p: a} in y) {}",
      "{x = 0, p: a}",
      "assignment_object_pattern",
    ],
    ["for await ([{x = 0}, a + b] of y) {}", "[{x = 0}, a + b]", "array"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const target = root.namedChild(0)?.childForFieldName("left");
    assert.equal(target?.type, expected, source);
    assert.equal(target?.text, left, source);
  }
  for (const source of [
    "for (const [a + b] of y) {}",
    "for ({p: a + } in y) {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("iteration declarations keep the keyword and only the bindings present in the source", () => {
  const parser = createParser();
  for (const keyword of ["let", "const", "var"]) {
    for (const [head, left, right] of [
      ["of x", [keyword], "x"],
      ["of of", [keyword], "of"],
      ["of of x", [keyword, "of"], "x"],
      ["in x.y", [keyword], "x.y"],
    ]) {
      const source = `for (${keyword} ${head});`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const loop = root.namedChild(0);
      assert.ok(loop);
      assert.deepEqual(
        loop.childrenForFieldName("left").map((node) => node.text),
        left,
        source,
      );
      assert.equal(loop.childForFieldName("right")?.text, right, source);
    }
    const source = `for (${keyword} of x.y);`;
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
});

test("classic for headers own declaration keywords, declarators and separators", () => {
  const parser = createParser();
  for (const keyword of ["var", "let", "const", "using", "await using"]) {
    const source = `for (${keyword} x: T = a, y = b; x; step()) {}`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const loop = root.namedChild(0);
    assert.ok(loop);
    assert.deepEqual(
      loop.childrenForFieldName("initializer").map((n) => n.text),
      [...keyword.split(" "), "x: T = a", ",", "y = b"],
    );
    assert.equal(
      loop.descendantsOfType("variable_declarator")[0].childForFieldName("type")
        ?.text,
      ": T",
    );
    assert.equal(loop.childForFieldName("update")?.text, "step()");
    assert.equal(loop.children.filter((n) => n.type === ";").length, 2);
  }
});

test("keyword names in constructors, declarations and index signatures use their syntactic context", () => {
  const parser = createParser();
  for (const { source, hasError } of [
    { source: "new await();", hasError: true },
    { source: "new (await(v));", hasError: false },
    { source: "type await = T;", hasError: true },
    { source: "type X = await;", hasError: false },
    {
      source: "function f(){ type await = T; new await as T; }",
      hasError: false,
    },
    { source: "function* f(){ new yield(); }", hasError: true },
    { source: "function* f(){ type yield = T; }", hasError: true },
    { source: "function* f(){ f<yield[]>(x); }", hasError: true },
    { source: "function* f(){ f<yield>(x); }", hasError: true },
    { source: "interface I { [await: string]: T }", hasError: false },
    {
      source: "async function f(){ interface I { [await: string]: T } }",
      hasError: true,
    },
    {
      source: "function* f(){ class C { [yield: string]: T } }",
      hasError: true,
    },
    {
      source: String.raw`async function f(){ type X = F<\u0061wait>; }`,
      hasError: false,
    },
    { source: "async function f(){ const g = (await) => x; }", hasError: true },
    {
      source: "async function f(){ const g = <T>(await) => x; }",
      hasError: false,
    },
    { source: "const g = (await) => x;", hasError: false },
    { source: "async function f(x = await) {}", hasError: true },
    {
      source: "async function f(){ type G = (x = await) => T; }",
      hasError: false,
    },
    {
      source: "function f(){ const g = async (x = await) => x; }",
      hasError: true,
    },
  ])
    assert.equal(parser.parse(source).rootNode.hasError, hasError, source);
});

test("methods and nested arrows own the context of their default expressions", () => {
  const source = `async function outer() {
    const o = { [await(key)]({x = await(a)}) {}, *g(x = yield(b)) {} };
    const f = (x = async (y = await(c)) => y, z = await(d)) => x;
    const value = (x = await(e));
    async(x = await(f));
  }`;
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  for (const [type, expected] of [
    ["await_expression", ["await(key)", "await(c)", "await(e)", "await(f)"]],
    ["yield_expression", ["yield(b)"]],
  ])
    assert.deepEqual(
      root.descendantsOfType(type).map((node) => node.text),
      expected,
    );
  assert.deepEqual(
    root
      .descendantsOfType("call_expression")
      .filter((node) => node.childForFieldName("function")?.text === "await")
      .map((node) => node.text),
    ["await(a)", "await(d)"],
  );
});

test("a class computed name distinguishes an await reference from a property name or nested function body", () => {
  const parser = createParser();
  for (const source of [
    "class C { [await] = x; }",
    "const C = class { static [await] = {await: x}; };",
    "class C { [await] = x; [await: string]: T; }",
    "class C { [await] = x; m() { return await; } }",
    "function f() { class C { [await] = await; } }",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const name = root.descendantsOfType("computed_property_name")[0];
    assert.equal(name.namedChild(0)?.type, "identifier", source);
  }
  for (const source of [
    "async function f() { class C { [await] = x; } }",
    "export class C { [await] = x; }",
    "export default class { [await] = x; }",
    "class C { x = await; [await] = y; }",
    "class C { [await] = x; m(p = await) {} }",
    "class C { [await] = () => await; }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("computed names and statements after a field recover the enclosing async generator context", () => {
  const source = `async function* f() {
    class C {
      [await(k)] = await(v);
      static [yield(k)] = yield(v)
      next = async () => await(w);
      text = await "s";
      fraction = yield .5;
    }
    await(x);
    yield(y);
  }`;
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  for (const [type, expected] of [
    ["await_expression", ["await(k)", "await(w)", 'await "s"', "await(x)"]],
    ["yield_expression", ["yield(k)", "yield .5", "yield(y)"]],
    ["call_expression", ["await(v)", "yield(v)"]],
  ])
    assert.deepEqual(
      root.descendantsOfType(type).map((node) => node.text),
      expected,
    );
});

test("class constructor names select a signature and preserve the spelling of its name", () => {
  const parser = createParser();
  for (const name of [
    "constructor",
    '"constructor"',
    String.raw`'constr\u0075ctor'`,
    String.raw`"\x63onstructor"`,
  ]) {
    const source = `class C { async static ${name} /* gap */ () { await; } }`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const method = root.descendantsOfType("method_definition")[0];
    const key = method.childForFieldName("name");
    const start = source.indexOf(name);
    assert.deepEqual(
      [key?.type, key?.text, key?.startIndex, key?.endIndex],
      [
        name === "constructor" ? "identifier" : "string",
        name,
        start,
        start + name.length,
      ],
    );
    assert.equal(method.childForFieldName("parameters")?.text, "()");
  }
  for (const { source, hasError } of [
    {
      source: 'class C { async ["constructor"]() { await; } }',
      hasError: true,
    },
    { source: "class C { constructor?() {} }", hasError: true },
    { source: "class C { constructor; }", hasError: true },
    { source: "class C { constructorName = 1; }", hasError: false },
    { source: "interface I { constructor: number }", hasError: false },
    { source: "const o = { constructor: 1 };", hasError: false },
  ])
    assert.equal(parser.parse(source).rootNode.hasError, hasError, source);
});

test("a type member owns its readonly modifier up to the end of the keyword", () => {
  const parser = createParser();
  const root = parser.parse(
    "type I = { readonly /* note */ b<T>(): T }",
  ).rootNode;
  assert.equal(root.hasError, false);
  const method = root.descendantsOfType("method_signature")[0];
  const modifier = method.firstChild;
  assert.ok(modifier);
  assert.deepEqual(
    [
      modifier.type,
      modifier.text,
      modifier.startIndex,
      modifier.endIndex,
      modifier.isNamed,
    ],
    ["readonly", "readonly", 11, 19, false],
  );
  assert.equal(method.childForFieldName("name")?.text, "b");
  const accessor = parser.parse(
    "interface I { readonly get\nb(): T }",
  ).rootNode;
  assert.equal(accessor.hasError, false);
  const getter = accessor.descendantsOfType("method_signature")[0];
  assert.deepEqual(
    getter.children.slice(0, 3).map((node) => node.text),
    ["readonly", "get", "b"],
  );
  for (const { source, hasError } of [
    { source: "type I = { public\nget b(): T }", hasError: true },
    { source: "type I = { readonly public\nset b(x: T) }", hasError: true },
    { source: "type I = { ordinary\nget b(): T }", hasError: false },
    { source: "type F = ({ readonly, x }: T) => U", hasError: false },
    { source: "interface I { readonly\u2028get [key](): T }", hasError: true },
    { source: "type I = { \\u0072eadonly\nget b(): T }", hasError: true },
    { source: "type I = { readonly\nget\nb(): T }", hasError: false },
    { source: "declare class C { readonly\nget b(): T }", hasError: false },
  ])
    assert.equal(parser.parse(source).rootNode.hasError, hasError, source);
});

test("only a statement boundary can separate a bare instantiation from the next expression", () => {
  const parser = createParser();
  for (const type of [
    "T",
    "A<B>, C",
    "A | B",
    "typeof ns.value",
    "T\n.Member",
    '{key: "value"}',
  ]) {
    const term = `f<${type}>`;
    const root = parser.parse(`const v = ${term}\nx;`).rootNode;
    assert.equal(root.hasError, false, term);
    assert.deepEqual(
      root.namedChildren.map((n) => n.type),
      ["lexical_declaration", "expression_statement"],
    );
    assert.equal(
      root.descendantsOfType("instantiation_expression")[0]?.text,
      term,
    );
    for (const expression of [`(${term}\nx)`, `(a + ${term}\n!x)`])
      assert.equal(
        parser.parse(expression).rootNode.hasError,
        true,
        expression,
      );
  }
});

test("a binding followed by an arrow starts a function type in a return annotation", () => {
  const parser = createParser();
  for (const head of [
    "(c)",
    "(/* before */ string /* after */)",
    "([a, ...b])",
    "({p: [x]})",
  ]) {
    const signature = `${head} => R`;
    const incomplete = `x = (b): ${signature};`;
    assert.equal(parser.parse(incomplete).rootNode.hasError, true, incomplete);
    const root = parser.parse(`x = (b): ${signature} => b;`).rootNode;
    assert.equal(root.hasError, false, signature);
    const arrow = root.descendantsOfType("arrow_function")[0];
    const result = arrow.childForFieldName("return_type")?.namedChild(0);
    assert.equal(result?.type, "function_type");
    assert.equal(result?.childForFieldName("parameters")?.text, head);
    assert.equal(result?.childForFieldName("return_type")?.text, "R");
    assert.equal(arrow.childForFieldName("body")?.text, "b");
  }
  for (const type of [
    "(C.D)",
    "((c))",
    "([T[]])",
    "({p: A | B})",
    "(true)",
    "(in)",
    "keyof (c)",
  ]) {
    const root = parser.parse(`x = (b): ${type} => b;`).rootNode;
    assert.equal(root.hasError, false, type);
    assert.equal(root.descendantsOfType("function_type").length, 0, type);
    assert.equal(root.descendantsOfType("arrow_function").length, 1, type);
  }
  for (const type of [
    "A | (c)",
    "A & (c)",
    "T extends U ? X : (c)",
    "Box<in>",
  ]) {
    const source = `x = (b): ${type} => b;`;
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
  const root = parser.parse("x = a ? (b) : (c) => d;").rootNode;
  assert.equal(root.hasError, false);
  const conditional = root.descendantsOfType("conditional_expression")[0];
  assert.equal(
    conditional.childForFieldName("alternative")?.type,
    "arrow_function",
  );
});

test("type list starters, expression operands and declaration names restrict reserved words", () => {
  const parser = createParser();
  for (const source of [
    "type R = F<break>;",
    "type R = F<(break)>;",
    "type R = [(break)];",
    "type R = A[(break)];",
    "type R<T extends (break)> = T;",
    "const x = typeof break;",
    "type break = T;",
    "interface I extends function {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const [source, node, spelling] of [
    ["type R = F<A | (break)>;", "parenthesized_type", "(break)"],
    ["type R = keyof new.Member<T>[];", "array_type", "new.Member<T>[]"],
    [
      String.raw`type R = typeof \u0062reak.x;`,
      "member_expression",
      String.raw`\u0062reak.x`,
    ],
    ['type R = typeof import("x").default;', "import_type", 'import("x")'],
    ["f<function>(x);", "type_arguments", "<function>"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(root.descendantsOfType(node)[0]?.text, spelling, source);
  }
});

test("generic arrow heads distinguish a leading variance modifier from later modifiers", () => {
  const parser = createParser();
  for (const prefix of ["", "async "]) {
    const head = `x = ${prefix}`;
    assert.equal(
      parser.parse(`${head}<in /* comment */ T>(x: T) => x;`).rootNode.hasError,
      true,
    );
    for (const parameters of [
      "out T",
      "const in T",
      "T, in U",
      "inout",
      "readonly",
      "string",
    ]) {
      const root = parser.parse(`${head}<${parameters}>(x: T) => x;`).rootNode;
      assert.equal(root.hasError, false, parameters);
      const arrow = root.descendantsOfType("arrow_function")[0];
      assert.equal(
        arrow.childForFieldName("type_parameters")?.text,
        `<${parameters}>`,
      );
    }
  }
  const root = parser.parse("type F = <in T>(x: T) => T;").rootNode;
  assert.equal(root.hasError, false);
  const signature = root.descendantsOfType("function_type")[0];
  assert.equal(signature.childForFieldName("type_parameters")?.text, "<in T>");
  for (const { source, hasError } of [
    { source: "x = <await>(value);", hasError: false },
    { source: "x = <await>(value: T) => value;", hasError: true },
    {
      source: "function f() { x = <await extends T>(value: T) => value; }",
      hasError: false,
    },
    {
      source: "function* f() { x = <yield>(value: T) => value; }",
      hasError: true,
    },
    { source: "x = <out extends T ? A : B>value;", hasError: false },
  ])
    assert.equal(parser.parse(source).rootNode.hasError, hasError, source);
});

test("TypeScript names use Unicode 15.1 in source and in identifier escapes", () => {
  const parser = createParser();
  function checkIdentifier(point, start, continuation) {
    const hex = point.toString(16);
    for (const spelling of [String.fromCodePoint(point), `\\u{${hex}}`]) {
      for (const [name, accepted] of [
        [spelling, start],
        [`a${spelling}`, continuation],
      ]) {
        for (const source of [
          `let ${name} = 1;`,
          `class C { #${name}; }`,
          `type ${name} = number;`,
        ]) {
          assert.equal(
            parser.parse(source).rootNode.hasError,
            !accepted,
            source,
          );
        }
      }
    }
  }

  for (const point of [0x2ebf0, 0x2ee5d]) checkIdentifier(point, true, true);
  for (const point of [0x200c, 0x200d, 0x30fb])
    checkIdentifier(point, false, true);
  for (const point of [0x2ee5e, 0x1c89, 0x105c0, 0x0558, 0x05c8])
    checkIdentifier(point, false, false);
});

test("an unclosed character class cannot consume a line terminator", () => {
  const parser = createParser();
  for (const end of ["\n", "\r", "\u2028", "\u2029"]) {
    const source = `/[a/[b${end}]/;`;
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
});

test("regular expression group names use Unicode 18 in every flag mode", () => {
  const parser = createParser();
  for (const flags of ["", "u", "v"]) {
    const name = "\u0558\u05c8";
    const source = `/(?<${name}>x)/${flags};`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("regex_identifier_text")[0]?.text,
      name,
    );
    const invalid = `/(?<\u05c8>x)/${flags};`;
    assert.equal(parser.parse(invalid).rootNode.hasError, true, invalid);
  }
});

test("regular expression flags preserve the pattern body, supplementary identifier and lazy modifier", () => {
  const parser = createParser();
  for (const flags of ["", "u", "v"]) {
    const root = parser.parse(`/(?<😀>a)\\1{2}?/${flags};`).rootNode;
    assert.equal(root.hasError, false);
    const [pattern] = root.descendantsOfType("regex_pattern");
    assert.equal(pattern.childForFieldName("body")?.type, "regex_disjunction");
    assert.equal(
      pattern.descendantsOfType("regex_identifier_text")[0].text,
      "😀",
    );
    const [quantifier] = pattern.descendantsOfType("regex_quantifier");
    assert.equal(quantifier.childForFieldName("modifier")?.text, "?");
  }
});

test("const assertions keep compound types distinct from the bare keyword", () => {
  const parser = createParser();
  for (const [text, kind] of [
    ["const", "const"],
    [String.raw`\u0063onst`, "const"],
    [String.raw`con\u{73}t[]`, "array_type"],
    [String.raw`\u0063onst.T`, "nested_type_identifier"],
    ["const[]", "array_type"],
    ["const.T", "nested_type_identifier"],
    ["const | U", "union_type"],
    ["const & U", "intersection_type"],
    ["const[K]", "indexed_access_type"],
    ["const<T>", "generic_type"],
    ["const?", "optional_type"],
  ]) {
    for (const source of [`<${text}>x;`, `x as ${text};`]) {
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const assertion = root.firstNamedChild?.firstNamedChild;
      const type = assertion?.childForFieldName("type");
      assert.equal(type?.type, kind, source);
      assert.equal(type?.text, text, source);
    }
  }
});

test("optional tags retain the operator, type arguments and template", () => {
  const parser = createParser();
  for (const { source, tag, types } of [
    { source: "f?.`x`;", tag: "f" },
    { source: "f?.<T>`x`;", tag: "f", types: "<T>" },
    { source: "f?.g?.<T>`x`;", tag: "f?.g", types: "<T>" },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.descendantsOfType("tagged_template")[0];
    assert.equal(node.childForFieldName("tag")?.text, tag);
    assert.equal(node.child(1)?.type, "?.");
    assert.equal(node.childForFieldName("type_arguments")?.text, types);
    assert.equal(node.childForFieldName("template")?.text, "`x`");
  }
});

test("a modifier can precede a rest or destructured parameter and can itself be a name", () => {
  const parser = createParser();
  for (const [parameter, binding] of [
    ["static\n{x}", "{x}"],
    ["public readonly [x]", "[x]"],
    ["async ...xs: T[]", "xs"],
    ["export\nx", "x"],
    ["in out x", "x"],
  ]) {
    const source = `function f(${parameter}, static) {}`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const params = root.descendantsOfType("formal_parameters")[0];
    const first = params.namedChild(0);
    assert.equal(first?.type, "parameter_property");
    assert.equal(first?.childForFieldName("name")?.text, binding);
    assert.equal(params.namedChild(1)?.type, "identifier");
  }
});

test("incomplete syntax and reserved names in restricted positions still produce errors", () => {
  const parser = createParser();
  for (const source of [
    "const,;",
    "const\nfoo();",
    "function f(const x) {}",
    "class C { static public {} }",
    "class C implements default {}",
    "@default class C {}",
    "@x[y] class C {}",
    "class C { @x.y[z] m() {} }",
    "class C { m(@new x[y] p) {} }",
    "import x = false;",
    "import x = ns.default;",
    "function f(): await is T {}",
    "function* g() { function f(): yield is T {} }",
    "interface I { m(): await is T; }",
    "type D = (readonly: unknown) => readonly\n is T;",
    "async function f() { ({await} = x); }",
    "l: for (;;) break await;",
    "function* g() { l: for (;;) continue yield; }",
    "type R = F<#x>;",
    "type R = A\n?;",
    "a?.;",
    "new.;",
    "import.;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a keyword followed directly by an identifier escape is part of one name", () => {
  const parser = createParser();
  for (const source of [
    String.raw`export const\u0078 = 1;`,
    String.raw`value instanceof\u{54};`,
    String.raw`for (x of\u0079);`,
    String.raw`class C extends\u0042 {}`,
    String.raw`@d class\u0045 {}`,
    String.raw`switch (x) { case\u0079: }`,
    String.raw`export { a as\u0062 };`,
    String.raw`type M = { [K in\u0054]: U };`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  const root = parser.parse(String.raw`const\u0078 = 1;`).rootNode;
  assert.equal(root.hasError, false);
  const name = root.descendantsOfType("identifier")[0];
  assert.deepEqual([name.startIndex, name.endIndex], [0, 11]);
});
