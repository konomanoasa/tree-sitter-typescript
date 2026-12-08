import assert from "node:assert/strict";
import test from "node:test";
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

test("escaped type and global keywords retain their source spelling and grammatical role", () => {
  const parser = createParser();
  const type = String.raw`\u0074ype`;
  const global = String.raw`globa\u{6c}`;
  for (const [source, owner, word, kind] of [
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
    const leaf = parent?.children.find((child) => child.type === kind);
    assert.ok(leaf, source);
    const start = source.indexOf(word);
    assert.deepEqual(
      [leaf.text, leaf.startIndex, leaf.endIndex, leaf.isNamed],
      [word, start, start + word.length, kind === "identifier"],
      source,
    );
  }
  assert.equal(parser.parse(`export ${type} {A};`).rootNode.hasError, true);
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
