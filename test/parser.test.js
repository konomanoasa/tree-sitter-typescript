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

test("iteration heads keep complete expressions before checking assignability", () => {
  const parser = createParser();
  for (const [head, operator, kind] of [
    ["for", "in", "for_in_statement"],
    ["for", "of", "for_of_statement"],
    ["for await", "of", "for_of_statement"],
  ]) {
    for (const [left, type] of [
      ["++x", "update_expression"],
      ["x++", "update_expression"],
      ["-x", "unary_expression"],
      ["a + b", "binary_expression"],
      ["a = b", "assignment_expression"],
      ["a, b", "sequence_expression"],
      ["a ? b in c : d", "conditional_expression"],
      ["await x", "await_expression"],
      ["yield x", "yield_expression"],
    ]) {
      const source = `${head} (${left} ${operator} y);`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const loop = root.firstNamedChild;
      assert.equal(loop?.type, kind, source);
      const target = loop?.childForFieldName("left");
      assert.equal(target?.type, type, source);
      assert.equal(target?.text, left, source);
      assert.equal(loop?.childForFieldName("right")?.text, "y", source);
    }
    for (const left of ["++-x", "a +", "a,", "x =>"]) {
      const source = `${head} (${left} ${operator} y);`;
      assert.equal(parser.parse(source).rootNode.hasError, true, source);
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

test("iteration declarations distinguish a binding named of from an empty list", () => {
  const parser = createParser();
  for (const keyword of ["let", "const", "var", "await using"]) {
    for (const [head, binding, right] of [
      ["of x", "", "x"],
      ["of of", "", "of"],
      ["of of x", "of", "x"],
      ["of in x.y", "of", "x.y"],
    ]) {
      const source = `for (${keyword} ${head});`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const loop = root.namedChild(0);
      assert.ok(loop);
      const left = loop.childrenForFieldName("left");
      const expected = keyword.split(" ");
      if (binding) expected.push(binding);
      assert.deepEqual(
        left.map((node) => node.text),
        expected,
        source,
      );
      assert.deepEqual(
        left.filter((node) => node.isNamed).map((node) => node.type),
        binding ? ["variable_declarator"] : [],
        source,
      );
      assert.equal(loop.childForFieldName("right")?.text, right, source);
    }
    const source = `for (${keyword} of x.y);`;
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
});

test("for headers keep each binding with its own type and initializer", () => {
  const parser = createParser();
  for (const keyword of ["var", "let", "const", "using", "await using"]) {
    for (const [start, end, kind, field] of [
      ["for", "; x; step()", "for_statement", "initializer"],
      ["for", " in obj", "for_in_statement", "left"],
      ["for", " of items", "for_of_statement", "left"],
      ["for await", " of items", "for_of_statement", "left"],
    ]) {
      const source = `${start} (${keyword} x: T = a, y = b${end}) {}`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const loop = root.namedChild(0);
      assert.ok(loop);
      assert.equal(loop.type, kind, source);
      const nodes = loop.childrenForFieldName(field);
      assert.deepEqual(
        nodes.map((node) => node.text),
        [...keyword.split(" "), "x: T = a", ",", "y = b"],
        source,
      );
      assert.deepEqual(
        nodes
          .filter((node) => node.type === "variable_declarator")
          .map((node) =>
            ["name", "type", "value"].map(
              (key) => node.childForFieldName(key)?.text,
            ),
          ),
        [
          ["x", ": T", "a"],
          ["y", undefined, "b"],
        ],
        source,
      );
      if (kind === "for_statement") {
        assert.equal(loop.childForFieldName("update")?.text, "step()");
        assert.equal(loop.children.filter((n) => n.type === ";").length, 2);
      }
    }
  }
});

test("loop separators follow complete declarators and distinguish a trailing comma from a binding", () => {
  const parser = createParser();
  for (const [source, expected] of Object.entries({
    "for (let in x.y);": ["let"],
    "for (const in x.y);": ["const"],
    "for (var in x.y);": ["var"],
    "for (let x, in obj);": ["let", "x", ","],
    "for (let x, of of xs);": ["let", "x", ",", "of"],
    "for (using of = value of xs);": ["using", "of = value"],
    "for (using {x}, [y] of xs);": ["using", "{x}", ",", "[y]"],
    "for (const x = (k in obj) of xs);": ["const", "x = (k in obj)"],
  })) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root.firstNamedChild
        ?.childrenForFieldName("left")
        .map((node) => node.text),
      expected,
      source,
    );
  }
  for (const source of [
    "for (let x, of xs);",
    "for (let x = in obj);",
    "for (var x,,y of xs);",
    "for (let x!: T of xs);",
    "for (let x = k in obj of xs);",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("nullish coalescing and disjunction share precedence below conjunction", () => {
  const parser = createParser();
  for (const [source, left, operator, right] of [
    ["x || y ?? z", "x || y", "??", "z"],
    ["x ?? y || z", "x ?? y", "||", "z"],
    ["x && y ?? z", "x && y", "??", "z"],
    ["x ?? y && z", "x", "??", "y && z"],
    ["x ?? y ?? z", "x ?? y", "??", "z"],
    ["x ?? (y || z)", "x", "??", "(y || z)"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const expr = root.firstNamedChild?.childForFieldName("expression");
    assert.equal(expr?.type, "binary_expression", source);
    assert.equal(expr?.childForFieldName("left")?.text, left, source);
    assert.equal(expr?.childForFieldName("operator")?.text, operator, source);
    assert.equal(expr?.childForFieldName("right")?.text, right, source);
  }
  for (const source of ["x ?? || z", "x && ?? z", "x ?? y ||"])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a modifier before a word operator can start a single statement but not a list item", () => {
  const parser = createParser();
  for (const [name, escaped] of [
    ["public", String.raw`\u0070ublic`],
    ["private", String.raw`pr\u0069vate`],
    ["protected", String.raw`protect\u{65}d`],
    ["static", String.raw`\u0073tatic`],
    ["readonly", String.raw`read\u006fnly`],
    ["accessor", String.raw`accesso\u0072`],
  ]) {
    for (const word of [name, escaped]) {
      for (const [op, type] of [
        ["as", "as_expression"],
        ["satisfies", "satisfies_expression"],
        ["in", "binary_expression"],
        ["instanceof", "binary_expression"],
      ]) {
        const expression = `${word} ${op} T`;
        const source = `if (ok) ${expression};`;
        const root = parser.parse(source).rootNode;
        assert.equal(root.hasError, false, source);
        const statement =
          root.firstNamedChild?.childForFieldName("consequence");
        assert.equal(statement?.type, "expression_statement", source);
        const value = statement?.childForFieldName("expression");
        assert.equal(value?.type, type, source);
        assert.equal(value?.text, expression, source);
        assert.equal(
          parser.parse(`${expression};`).rootNode.hasError,
          true,
          expression,
        );
      }
    }
  }
});

test("only a line break permits throw to end without an argument", () => {
  const parser = createParser();
  for (const source of [
    "throw",
    "throw;",
    "throw /**/;",
    "throw // no terminator",
    "throw\u0085;",
    "{ throw }",
    "throw x + ;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "throw\n",
    "throw\r",
    "throw\u2028",
    "throw\u2029",
    "throw // comment\r\n",
    "{ throw\n}",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const statement = root.descendantsOfType("throw_statement")[0];
    assert.equal(statement?.childForFieldName("argument"), null, source);
  }
});

test("throw owns an explicit semicolon on the next line before else", () => {
  const root = createParser().parse(
    "if (failed) throw\n; else recover();",
  ).rootNode;
  assert.equal(root.hasError, false);
  const branch = root.firstNamedChild?.childForFieldName("consequence");
  assert.equal(branch?.type, "throw_statement");
  assert.deepEqual(
    branch?.children.map((child) => child.type),
    ["throw", ";"],
  );
});

test("statement lists respect line breaks, operator escapes and nested statement positions", () => {
  const parser = createParser();
  for (const source of [
    "x; public /* gap */ as T;",
    "function f() { static in obj; }",
    "namespace N { private as T; }",
    "class C { static { readonly satisfies T; } }",
    "switch (x) { case 1: protected instanceof C; }",
    "switch (x) { default: accessor as T; }",
    String.raw`public \u0061s T;`,
    String.raw`if (ok) public \u0061s T;`,
    "static public static class C {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "public /*\n*/ in obj;",
    "static\ninstanceof C;",
    "if (ok) ; else static as T;",
    "label: private as T;",
    "while (ok) readonly satisfies T;",
    "x = public as T;",
    "export default protected as T;",
    "abstract as T; async as T; override as T; declare as T;",
    "public.x; static(); readonly + x;",
    "async public => 1;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("a modifier at the start of an arrow needs an identifier before it can introduce a parameter", () => {
  const parser = createParser();
  for (const [parameter, name] of [
    ["public {a}", "{a}"],
    ["public [a]", "[a]"],
    ["readonly /* gap */ ...rest: T[]", "rest"],
    ["static\n{x}", "{x}"],
    ["async x", "x"],
    ["public as", "as"],
    ["public in x", "x"],
  ]) {
    for (const source of [`(${parameter}) => 1;`, `async (${parameter}) => 1;`])
      assert.equal(parser.parse(source).rootNode.hasError, true, source);
    const source = `type F = (${parameter}) => void;`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const property = root.descendantsOfType("parameter_property")[0];
    assert.equal(property?.childForFieldName("name")?.text, name, source);
  }
  for (const source of [
    "(public x) => 1;",
    "(public readonly {a}) => 1;",
    "(x, public {a}) => 1;",
    "<T>(public [a]) => 1;",
    "(public: T) => 1;",
    "(async) => 1;",
    "(public [a]);",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("arrow lookahead checks the name after a modifier in the enclosing context", () => {
  const parser = createParser();
  for (const source of [
    "async function f() { (public await) => 1; }",
    String.raw`function* f() { async (public \u0079ield) => 1; }`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "(public await) => 1;",
    "async function f() { <T>(public await) => 1; }",
    "function* f() { type F = (public yield) => void; }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("decorators and modifiers keep their order on the declaration", () => {
  const parser = createParser();
  for (const { source, type, prefix } of [
    {
      source: "@x public class D {}",
      type: "class_declaration",
      prefix: ["@x", "public", "class"],
    },
    {
      source: "@x default class D {}",
      type: "class_declaration",
      prefix: ["@x", "default", "class"],
    },
    {
      source: "@x static\nreadonly interface I {}",
      type: "interface_declaration",
      prefix: ["@x", "static", "readonly", "interface"],
    },
    {
      source: "@a<T>() @b type T = number;",
      type: "type_alias_declaration",
      prefix: ["@a<T>()", "@b", "type"],
    },
    {
      source: "@x default @y enum E {}",
      type: "enum_declaration",
      prefix: ["@x", "default", "@y", "enum"],
    },
    {
      source: "@x default async function*() {}",
      type: "async_generator_declaration",
      prefix: ["@x", "default", "async", "function", "*"],
    },
    {
      source: "@x override namespace N {}",
      type: "namespace_declaration",
      prefix: ["@x", "override", "namespace"],
    },
    { source: "@x var y;", type: "variable_statement", prefix: ["@x", "var"] },
    {
      source: "@x using [y] = z;",
      type: "lexical_declaration",
      prefix: ["@x", "using"],
    },
    {
      source: "@x import a = b;",
      type: "import_alias_declaration",
      prefix: ["@x", "import"],
    },
    {
      source: "@x import('m');",
      type: "import_declaration",
      prefix: ["@x", "import", "('m')"],
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.firstNamedChild;
    assert.equal(node?.type, type, source);
    assert.deepEqual(
      node?.children.slice(0, prefix.length).map((child) => child.text),
      prefix,
      source,
    );
    assert.equal(node?.firstNamedChild?.type, "decorator", source);
  }
});

test("an export owns only the decorators before export", () => {
  const parser = createParser();
  for (const { source, outer, inner, type } of [
    {
      source: "@a export class D {}",
      outer: ["@a"],
      inner: [],
      type: "class_declaration",
    },
    {
      source: "export @b enum E {}",
      outer: [],
      inner: ["@b"],
      type: "enum_declaration",
    },
    {
      source: "@a export default @b function() {}",
      outer: ["@a"],
      inner: ["@b"],
      type: "function_declaration",
    },
    {
      source: "export default @x class D {}",
      outer: [],
      inner: ["@x"],
      type: "class_declaration",
    },
    {
      source: "@a static export @b async function f() {}",
      outer: ["@a"],
      inner: ["@b"],
      type: "async_function_declaration",
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const statement = root.firstNamedChild;
    const declaration = statement?.childForFieldName("declaration");
    assert.equal(statement?.type, "export_declaration", source);
    assert.equal(declaration?.type, type, source);
    for (const { node, expected } of [
      { node: statement, expected: outer },
      { node: declaration, expected: inner },
    ])
      assert.deepEqual(
        node?.namedChildren
          .filter((child) => child.type === "decorator")
          .map((child) => child.text),
        expected,
        source,
      );
  }
});

test("an export after repeated declare modifiers keeps its decorated declaration", () => {
  const parser = createParser();
  const source = "static declare declare export @x class D {}";
  const root = parser.parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.equal(root.namedChildCount, 1);
  let node = root.firstNamedChild;
  for (const type of [
    "ambient_declaration",
    "ambient_declaration",
    "export_declaration",
  ]) {
    assert.equal(node?.type, type);
    node = node?.childForFieldName("declaration");
  }
  assert.equal(node?.type, "class_declaration");
  assert.equal(node?.firstNamedChild?.text, "@x");
});

test("a decorator list requires a declaration and a valid modifier boundary", () => {
  const parser = createParser();
  for (const source of [
    "@x if (ok) {}",
    "@x f();",
    "public @x class D {}",
    "@x public\nclass D {}",
    "@x type /*\n*/ T = number;",
    "export declare @x class D {}",
    "@x default enum E {}",
    "@x export @y default @z class D {}",
    "export default @x class D {}.p;",
    "@x static declare static class C {}",
    "@x \\u0070ublic class D {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "@x export type {a} from 'm';",
    "@x export type * from 'm';",
    "export default (class D {}).p;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("enum members suspend await and yield and restore the enclosing function", () => {
  const parser = createParser();
  for (const { source, outer } of [
    {
      source:
        "async function g(){ @d enum E { [await(k)] = await(v) } await(v); }",
      outer: "await_expression",
    },
    {
      source: "function* g(){ enum E { [yield(k)] = yield(v) } yield(v); }",
      outer: "yield_expression",
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType([
          "call_expression",
          "await_expression",
          "yield_expression",
        ])
        .map((node) => node.type),
      ["call_expression", "call_expression", outer],
      source,
    );
  }
});

test("parameter decorators inherit await from the enclosing scope and yield from the function", () => {
  const parser = createParser();
  for (const source of [
    "async function g(){ function f(@d(await) x) {} }",
    "function g(){ function* f(@d(yield => 0) x) {} }",
    "const f = (a, @d(await) x) => x;",
    "class C { *m(@d(await) x) {} }",
    "class C { set p(@d(await) x) {} }",
    "interface I { m(@d(await) x): void }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "function g(){ async function f(@d(await) x) {} }",
    "function* g(){ function f(@d(yield => 0) x) {} }",
    "type T = { m(@d(await) x): void };",
    "type F = (a, @d(await) x) => void;",
    "type F = <U>(@d(await) x) => U;",
    "type C = new (@d(await) x) => X;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("each decorator list restores the context for initializers and function bodies", () => {
  const parser = createParser();
  for (const { source, expected } of [
    {
      source:
        "async function g(){ function f(@d(await(v)) x = await(v)) { await(v); } await(v); }",
      expected: [
        "await_expression",
        "call_expression",
        "call_expression",
        "await_expression",
      ],
    },
    {
      source:
        "function g(){ async function f(@d(await(v)) x = await(v)) { await(v); } await(v); }",
      expected: [
        "call_expression",
        "await_expression",
        "await_expression",
        "call_expression",
      ],
    },
    {
      source:
        "function g() { async function* f(@d(await(v), yield(w)) x = await(v)) {} }",
      expected: ["call_expression", "yield_expression", "await_expression"],
    },
    {
      source:
        "class C { m(@a(await(1)) public export @b(await(2)) x = await(3)) {} }",
      expected: ["await_expression", "await_expression", "call_expression"],
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const expressions = root.descendantsOfType([
      "call_expression",
      "await_expression",
      "yield_expression",
    ]);
    assert.deepEqual(
      expressions
        .filter((node) => /^(await|yield)\(/.test(node.text))
        .map((node) => node.type),
      expected,
      source,
    );
  }
});

test("module parameter decorators follow exports and await references in initializers", () => {
  const parser = createParser();
  for (const source of [
    "export function f(@d({await}) x) {}",
    "async function f(@d({await}) x = z.await) {}",
    "class C { m(@d({await}) x) {} [await](a = await) {} }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "function f(@d({await}) x) {}",
    "class C { m(@d({await}) x) {} [await]() {} }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("a decorator needs an established parameter list in an arrow or function type", () => {
  const parser = createParser();
  for (const source of [
    "(@d x) => 1;",
    "async (/* gap */ @d x: T) => 1;",
    "type F = (@d x) => void;",
    "f<(@d x) => T>(value);",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "function f(@d x) {}",
    "(a, @d x) => 1;",
    "<T>(@d x) => 1;",
    "type F = (a, @d x) => void;",
    "type F = <T>(@d x) => void;",
    "type F = new (@d x) => T;",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("decorated_parameter")[0]?.text,
      "@d x",
      source,
    );
  }
});

test("an arrow parameter named satisfies is possible only at an arrow head", () => {
  const parser = createParser();
  for (const source of [
    "(public satisfies T);",
    String.raw`(\u0070ublic satisfies T);`,
    "async (readonly satisfies T);",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "(public as T);",
    "(async satisfies T);",
    "f(public satisfies T);",
    "x + (public satisfies T);",
    "if (readonly satisfies T) {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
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

test("after a static modifier, static can name a member or introduce a block", () => {
  const parser = createParser();
  const root = parser.parse(
    "class C { static static; static static() {} static static {} }",
  ).rootNode;
  assert.equal(root.hasError, false);
  const body = root.firstNamedChild?.childForFieldName("body");
  assert.ok(body);
  const [field, method, block] = body.namedChildren;
  assert.equal(field.type, "class_field");
  assert.equal(field.childForFieldName("name")?.text, "static");
  assert.equal(method.type, "static_method");
  assert.equal(
    method.firstNamedChild?.childForFieldName("name")?.text,
    "static",
  );
  assert.equal(block.type, "class_static_block");
  assert.deepEqual(
    block.children.map((child) => child.type),
    ["static", "static", "statement_block"],
  );
  for (const source of [
    "class C { static static x; }",
    "class C { static\nstatic x; }",
    "class C { static public static #x; }",
    "class C { static static m() {} }",
    "class C { async static static m() {} }",
    "class C { static async static get x() {} }",
    "class C { static static [x: string]: T; }",
    "class C { static static static {} }",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a class index signature owns its decorators and modifiers", () => {
  const root = createParser().parse(
    "class C { @d static async [p: string]: T; }",
  ).rootNode;
  assert.equal(root.hasError, false);
  const signature = root.descendantsOfType("index_signature")[0];
  assert.deepEqual(
    signature.children.slice(0, 3).map((child) => child.type),
    ["decorator", "static", "async"],
  );
  assert.equal(signature.childForFieldName("name")?.text, "p");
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

test("private property access is invalid throughout an optional chain", () => {
  const parser = createParser();
  for (const source of [
    "class C { #p = 1; f(x: C | null) { return x?.#p; } }",
    "x?./* gap */#\\u0070;",
    "x?.a.#p;",
    "x?.[key].#p;",
    "x?.().#p;",
    "x?.a!.#p;",
    "x?.a<T>().#p;",
    "x?.`t`.#p;",
    "x?.a!.b`t`.#p;",
    "for (x?.a.#p of xs);",
    "@x?.a.#p class C {}",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("private access before or outside an optional chain keeps its property field", () => {
  const parser = createParser();
  for (const [source, object] of [
    ["x.#p?.()", "x"],
    ["(x?.a).#p", "(x?.a)"],
    ["x?.f(y.#p)", "y"],
    ["x?.[y.#p]", "y"],
    ["x?.a!`t`.#p", "x?.a!`t`"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const property = root.descendantsOfType("private_identifier")[0];
    const member = property.parent;
    assert.equal(member?.type, "member_expression", source);
    assert.equal(member?.childForFieldName("object")?.text, object, source);
    assert.equal(member?.childForFieldName("property")?.text, "#p", source);
  }
});

test("a name after a line break following a dot cannot precede another name on that line", () => {
  const parser = createParser();
  for (const source of [
    "x = a.\nb in c;",
    "for (using.\nx of y);",
    "x = a.\n#b as T;",
    "x = a?.\nb as T;",
    "x = f()./*\n*/\\u0062 satisfies T;",
    "x = a.\u2028if instanceof C;",
    "class C extends NS.\nBase implements I {}",
    "type T = R.\nB extends C ? D : E;",
    "type T = typeof ns.\nB extends C ? D : E;",
    "@ns.\nd class C {}",
    "class C { @ns.\nd #x; }",
    'import("m").\nx in c;',
    'type T = import("m").A.\nx extends U ? X : Y;',
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);

  for (const [source, property] of [
    ["x = a\n.b in c;", "b"],
    ["x = a.\nb + c;", "b"],
    ["x = a.\nb\nin c;", "b"],
    ["x = a.\nb() in c;", "b"],
    ["x = a?.\n[b] in c;", "b"],
    ["for (using.\nx /*\n*/ of y);", "x"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const member = root.descendantsOfType("member_expression")[0];
    assert.equal(member.childForFieldName("property")?.text, property, source);
  }
});

test("a question mark after an assertion belongs to the type or the conditional expression", () => {
  const parser = createParser();
  for (const [source, owner, text] of [
    ["x as T?;", "optional_type", "T?"],
    ["x as T?.2 : z;", "conditional_expression", "x as T?.2 : z"],
    [
      "x satisfies T\n? y : z;",
      "conditional_expression",
      "x satisfies T\n? y : z",
    ],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.descendantsOfType(owner)[0];
    assert.equal(node.text, text, source);
    assert.ok(
      node.children.some((child) => child.type === "?" && child.text === "?"),
      source,
    );
  }
});

test("meta properties and the first qualifier of an import type allow a following keyword", () => {
  const parser = createParser();
  for (const source of [
    "import.\nmeta in c;",
    "new.\ntarget in c;",
    'type T = import("m").\nx extends U ? X : Y;',
    'type T = typeof import("m").\nx extends U ? X : Y;',
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("import takes type arguments in heritage clauses and expressions", () => {
  const parser = createParser();
  for (const [source, owner, field] of [
    [
      "class C implements import<T> {}",
      "instantiation_expression",
      "expression",
    ],
    [
      "interface I extends import<T> {}",
      "instantiation_expression",
      "expression",
    ],
    ["class C extends import<T> {}", "class_declaration", "heritage"],
    ["const x = import<T>;", "instantiation_expression", "expression"],
    ["import<T>`tag`;", "tagged_template", "tag"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.descendantsOfType(owner)[0];
    const keyword = node.childForFieldName(field);
    assert.equal(keyword?.type, "import", source);
    assert.equal(keyword?.isNamed, false, source);
    assert.equal(node.childForFieldName("type_arguments")?.text, "<T>", source);
  }
});

test("import distinguishes a typed call from a comparison at a single less-than sign", () => {
  const parser = createParser();
  for (const source of [
    "import /* gap */ <T>(s, opts);",
    "for (import<T>(s, opts);;);",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const call = root.descendantsOfType("import_call")[0];
    assert.equal(call.firstChild?.text, "import");
    assert.equal(call.childForFieldName("type_arguments")?.text, "<T>");
    assert.equal(call.childForFieldName("source")?.text, "s");
    assert.equal(call.childForFieldName("options")?.text, "opts");
  }
  const comparison = parser.parse("import<T> + x;").rootNode;
  assert.equal(comparison.hasError, false);
  const outer = comparison.firstNamedChild?.childForFieldName("expression");
  assert.equal(outer?.childForFieldName("operator")?.text, ">");
  const inner = outer?.childForFieldName("left");
  assert.equal(inner?.childForFieldName("operator")?.text, "<");
  assert.equal(inner?.childForFieldName("left")?.type, "import");
  for (const source of [
    "import;",
    "import <= x;",
    "import << x;",
    "new import<T>(x);",
    "import<T>.x;",
    "type T = import<U>;",
    String.raw`imp\u006frt<T>;`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("a quoted module specifier ends at its closing quote", () => {
  const parser = createParser();
  for (const source of [
    "import {} from 'm' + x;",
    "export * from 'm'.name;",
    "import x = require('m', y);",
    "import source 'm' as T;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const [source, owner, type] of [
    ["import {} from ('m') + x;", "import_declaration", "binary_expression"],
    ["export * from ns.name;", "export_declaration", "member_expression"],
    [
      "import x = require(import<T>);",
      "external_module_reference",
      "instantiation_expression",
    ],
    ["import false, x;", "import_declaration", "sequence_expression"],
    ["import source /m/;", "import_declaration", "regex_literal"],
    ["import defer [x];", "import_declaration", "array"],
    [String.raw`export {} from \u0078;`, "export_declaration", "identifier"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.descendantsOfType(owner)[0];
    assert.equal(node.childForFieldName("source")?.type, type, source);
  }
});

test("from can be the binding after a phase or a type-only modifier", () => {
  const parser = createParser();
  for (const { source, phase, binding, specifier } of [
    {
      source: "import source from from import<T>;",
      phase: "source",
      binding: "from",
      specifier: "import<T>",
    },
    { source: "import defer from 'm';", binding: "defer", specifier: "'m'" },
    {
      source: "import defer data from mod;",
      phase: "defer",
      binding: "data",
      specifier: "mod",
    },
    { source: "import type from from 'm';", binding: "from", specifier: "'m'" },
    {
      source: "import type from import<T>;",
      binding: "type",
      specifier: "import<T>",
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const node = root.firstNamedChild;
    assert.ok(node);
    assert.equal(node.childForFieldName("phase")?.type, phase, source);
    assert.equal(node.childForFieldName("clause")?.text, binding, source);
    assert.equal(node.childForFieldName("source")?.text, specifier, source);
  }
  for (const source of [
    "import type from from;",
    "import source from x;",
    "import defer from x;",
    String.raw`export {} from\u0078;`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("only imports attach attributes across a line break after the module specifier", () => {
  const parser = createParser();
  for (const source of [
    "import x from mod\nwith { type: info.kind };",
    "export * from 'm' with { type: info.kind };",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const attributes = root.firstNamedChild?.childForFieldName("attributes");
    const entry = attributes?.firstNamedChild;
    assert.equal(entry?.childForFieldName("value")?.type, "member_expression");
  }
  const root = parser.parse("export * from mod\nwith (o) s();").rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root.namedChildren.map((child) => child.type),
    ["export_declaration", "with_statement"],
  );
  assert.equal(
    parser.parse("export {x} from mod /*\n*/ with { type: 'json' };").rootNode
      .hasError,
    true,
  );
});

test("an import type requires a type and accepts only a with clause for options", () => {
  const parser = createParser();
  for (const source of [
    "type T = import(x + 1);",
    "type T = import('m', { type: 'json' });",
    "type T = import('m', { with: { x } });",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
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
    "(readonly x)",
    "(public [a])",
    "(readonly {p: T})",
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
    "(readonly [a: T])",
    "(readonly\n[a])",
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

test("a modifier alone cannot commit a comparison to a function type argument", () => {
  const parser = createParser();
  for (const [source, kind] of [
    ["f<(public in x)>(v);", "binary_expression"],
    ["f<(public [a, b])>(v);", "binary_expression"],
    ["f<(x as T)>(v);", "binary_expression"],
    ["f<(public [a])>(v);", "call_expression"],
    ["f<(public [a, b]) => T>(v);", "call_expression"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.firstNamedChild?.childForFieldName("expression")?.type,
      kind,
      source,
    );
  }
  for (const source of [
    "f<(public x: T)>(v);",
    "f<(x < y)>(v);",
    "f<(x << y)>(v);",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
});

test("tuple labels follow the type starter rules until a rest marker", () => {
  const parser = createParser();
  for (const [source, spelling, kind] of [
    ["type T = [function: U];", "function", "identifier"],
    ["type T = [new: U];", "new", "identifier"],
    ["type T = [typeof: U];", "typeof", "identifier"],
    ["type T = [this: U];", "this", "identifier"],
    ["type T = [true: U];", "true", "identifier"],
    ["type T = [false: U];", "false", "identifier"],
    ["type T = [null: U];", "null", "identifier"],
    [
      String.raw`type T = [v\u{6f}id?: U];`,
      String.raw`v\u{6f}id`,
      "identifier",
    ],
    [
      String.raw`type T = [...\u0062reak: U[]];`,
      String.raw`\u0062reak`,
      "identifier",
    ],
    ["type T = [... /* gap */ #x: U[]];", "#x", "private_identifier"],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const member = root.descendantsOfType("named_tuple_member")[0];
    const name = member.childForFieldName("name");
    assert.equal(name?.type, kind, source);
    assert.equal(name?.text, spelling, source);
  }
  for (const source of [
    "type T = [break: U];",
    String.raw`type T = [\u0062reak?: U];`,
    "type T = [A, class: U];",
    "type T = [#x: U];",
    "type T = [...'label': U[]];",
    "type T = [...1: U[]];",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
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

test("a template type without substitutions keeps each escape with its original spelling", () => {
  const root = createParser().parse(
    `f<\`a\\8\\x41\\u00z\\\${T}\\9\`>(x);`,
  ).rootNode;
  assert.equal(root.hasError, false);
  const call = root.descendantsOfType("call_expression")[0];
  const type = call.childForFieldName("type_arguments")?.firstNamedChild;
  assert.equal(type?.type, "template_literal_type");
  assert.deepEqual(
    type?.namedChildren.map((child) => [child.type, child.text]),
    [
      ["template_content", "a"],
      ["invalid_escape_sequence", "\\8"],
      ["escape_sequence", "\\x41"],
      ["invalid_escape_sequence", "\\u00"],
      ["template_content", "z"],
      ["escape_sequence", "\\$"],
      ["template_content", "{T}"],
      ["invalid_escape_sequence", "\\9"],
    ],
  );
});

test("only tagged templates can mix invalid escapes with substitutions", () => {
  const parser = createParser();
  for (const source of [
    `type T = \`\\1\${string}\`;`,
    `type T = \`\${string}\\8\`;`,
    `type T = \`\${string}\\x\${number}\`;`,
    `type T = \`\${\`\\1\${string}\`}\`;`,
    "type T = '\\1';",
    "type T = `\\1;",
    "const x = `\\1`;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);

  const root = parser.parse(`tag\`\\1\${x}\\8\`;`).rootNode;
  assert.equal(root.hasError, false);
  const template = root.descendantsOfType("template_string")[0];
  assert.deepEqual(
    template.namedChildren.map((child) => child.type),
    [
      "invalid_escape_sequence",
      "template_substitution",
      "invalid_escape_sequence",
    ],
  );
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

test("export can introduce a parameter or a second group of decorators", () => {
  const parser = createParser();
  for (const [parameter, children] of [
    ["export @d x", ["export", "@d", "x"]],
    ["default @d {a}", ["default", "@d", "{a}"]],
    ["export default @d x", ["export", "default", "@d", "x"]],
    [
      "@a static export @b readonly x: T",
      ["@a", "static", "export", "@b", "readonly x: T"],
    ],
  ]) {
    const source = `function f(${parameter}) {}`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const params = root.firstNamedChild?.childForFieldName("parameters");
    const decorated = params?.firstNamedChild;
    assert.equal(decorated?.type, "decorated_parameter", source);
    assert.deepEqual(
      decorated?.children.map((child) => child.text),
      children,
      source,
    );
  }
  for (const source of [
    "function f(export {x}) {}",
    "function f(export as) {}",
    String.raw`function f(export \u0074ype) {}`,
    "function f(public @d x) {}",
    "function f(export @a export @b x) {}",
    "type F = (export @d x) => void;",
    "(export @d x) => 1;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "function f(export [x]) {}",
    "function f(export ...x) {}",
    "function f(export readonly {x}) {}",
    "type F = (x, export @d y) => void;",
    "<T>(export @d x) => 1;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, false, source);
});

test("static can name a parameter after a static modifier but cannot modify it twice", () => {
  const parser = createParser();
  for (const source of [
    "function f(static static x) {}",
    "function f(static readonly static ...xs) {}",
    "class C { constructor(static export @d static x) {} }",
    "type F = (static static {x}) => void;",
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  for (const source of [
    "function f(static static) {}",
    "function f(static readonly static: T) {}",
    "function f(static export @d readonly static) {}",
    "(static static) => 1;",
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const property = root.descendantsOfType("parameter_property")[0];
    assert.equal(property?.childForFieldName("name")?.text, "static", source);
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
    "@x<T> @y class C {}",
    "class C { m(@x<T> @y p) {} }",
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

test("a return predicate requires an identifier followed by an unescaped is", () => {
  const parser = createParser();
  for (const source of [
    String.raw`function f(): asserts \u0069s {}`,
    String.raw`type F = () => keyof i\u0073;`,
    String.raw`function f(): \u0062reak is T {}`,
    String.raw`type F = () => cl\u0061ss is T;`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);

  for (const [source, type, parameter] of [
    [
      String.raw`type P = asserts \u0069s;`,
      "asserts_predicate",
      String.raw`\u0069s`,
    ],
    ["type P = asserts is;", "asserts_predicate", "is"],
    [
      String.raw`function f(): \u0061sserts is T {}`,
      "type_predicate",
      String.raw`\u0061sserts`,
    ],
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const predicate = root.descendantsOfType(type)[0];
    assert.equal(
      predicate?.childForFieldName("parameter")?.text,
      parameter,
      source,
    );
  }
  const root = parser.parse(String.raw`function f(): \u0062reak {}`).rootNode;
  assert.equal(root.hasError, false);
  const result = root.firstNamedChild?.childForFieldName("return_type");
  assert.equal(result?.firstNamedChild?.type, "type_identifier");
});

test("only a construct signature requires the literal new keyword at a member name", () => {
  const parser = createParser();
  for (const source of [
    String.raw`type X = { \u006eew(): T };`,
    String.raw`interface I { n\u0065w /**/ <T>(): U }`,
  ])
    assert.equal(parser.parse(source).rootNode.hasError, true, source);

  const source = String.raw`type X = {
    new(): T;
    \u006eew: U;
    n\u0065w?(): U;
    readonly ne\u0077(): U;
  };`;
  const root = parser.parse(source).rootNode;
  assert.equal(root.hasError, false);
  const members = root.firstNamedChild?.childForFieldName("value");
  assert.deepEqual(
    members?.namedChildren.map((node) => node.type),
    [
      "construct_signature",
      "property_signature",
      "method_signature",
      "method_signature",
    ],
  );
});

test("an escaped declare before a name forms a separate expression statement", () => {
  const parser = createParser();
  const root = parser.parse(String.raw`\u0064eclare x;`).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root.namedChildren.map((statement) => [
      statement.type,
      statement.childForFieldName("expression")?.text,
    ]),
    [
      ["expression_statement", String.raw`\u0064eclare`],
      ["expression_statement", "x"],
    ],
  );
  assert.equal(
    parser.parse(String.raw`\u0064eclare const x: T;`).rootNode.hasError,
    true,
  );
});

test("escaped type operators cannot stand alone as types or type arguments", () => {
  const parser = createParser();
  for (const word of [String.raw`\u006beyof`, String.raw`\u0075nique`]) {
    for (const source of [`type X = ${word};`, `f<${word}>(x);`])
      assert.equal(parser.parse(source).rootNode.hasError, true, source);
    const qualified = `type X = ns.${word};`;
    assert.equal(parser.parse(qualified).rootNode.hasError, false, qualified);
  }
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
