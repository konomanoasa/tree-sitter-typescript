import assert from "node:assert/strict";
import { test } from "node:test";
import { buildParser, createTreeSitter } from "../scripts/tree-sitter.js";

const before = "const before = 0;";
const after = "const after = 1;";
const both = [before, after];
const parseTimeoutMs = 10_000;

const cases = [
  {
    name: "a missing type annotation operand preserves both declarations",
    source: "const x: T = v;",
    remove: " T",
    kept: both,
  },
  {
    name: "an unclosed outer type argument list preserves both declarations",
    source: "type X = F<G<T>>;",
    remove: ">",
    kept: both,
  },
  {
    name: "a missing conditional type colon preserves both declarations",
    source: "type R<T> = T extends U ? A : B;",
    remove: ": ",
    kept: both,
  },
  {
    name: "a missing mapped type colon leaves the closing brace available",
    source: "type X = { [K in keyof T]?: T[K] };",
    remove: ":",
    kept: both,
  },
  {
    name: "an unfinished mapped key alias preserves the preceding declaration",
    source: "type X<T> = { readonly [K in keyof T as F<K>]-?: T[K] };",
    remove: "K>]-?: T[K] };",
    kept: [before],
  },
  {
    name: "an open interface preserves the preceding declaration",
    source: "interface I { x: string; }",
    remove: " }",
    kept: [before],
  },
  {
    name: "a missing generic arrow body preserves the preceding declaration",
    source: "const f = <T>(x: T): T => x;",
    remove: "x",
    kept: [before],
  },
  {
    name: "an unclosed generic function preserves the preceding declaration",
    source: "function f<T>(x: T): T { return x; }",
    remove: " }",
    kept: [before],
  },
  {
    name: "an open namespace preserves the preceding declaration",
    source: "namespace N { export const a = 1; }",
    remove: " }",
    kept: [before],
  },
  {
    name: "an open ambient module preserves the preceding declaration",
    source: 'declare module "x" { export function f(): void; }',
    remove: " }",
    kept: [before],
  },
  {
    name: "an open if block preserves the preceding declaration",
    source: "if (ok) { run(); }",
    remove: " }",
    kept: [before],
  },
  {
    name: "an open switch case preserves the preceding declaration",
    source: "switch (x) { case 1: run(); }",
    remove: " }",
    kept: [before],
  },
  {
    name: "an open method body preserves the preceding declaration",
    source: "class C { a() { f(); } }",
    remove: " } }",
    kept: [before],
  },
  {
    name: "an open arrow body preserves the preceding declaration",
    source: "run((x) => { f(); });",
    remove: " });",
    kept: [before],
  },
  {
    name: "a missing with header close preserves both declarations",
    source: "with (obj) {}",
    remove: ")",
    kept: both,
  },
  {
    name: "a missing typed catch parameter close preserves both declarations",
    source: "try { run(); } catch (e: unknown) { throw e; }",
    remove: ")",
    kept: both,
  },
  {
    name: "a missing catch keyword preserves the preceding declaration",
    source: "try {} catch (e) {}",
    remove: "catch ",
    kept: [before],
  },
  {
    name: "a semicolon after an open returned object preserves both declarations",
    source: "const f = function() { return { a, b }; };",
    remove: "b }",
    insert: "b ",
    kept: both,
  },
  {
    name: "a semicolon after an unclosed throw operand preserves both declarations",
    source: "function f() { throw (a,b); }",
    remove: ");",
    insert: ";",
    kept: both,
  },
  {
    name: "an unclosed string preserves the preceding declaration",
    source: "const s = 'text';",
    remove: "';",
    kept: [before],
  },
  {
    name: "an unclosed substitution preserves the preceding declaration",
    source: `const t = \`x\${a} tail\`;`,
    remove: "}",
    kept: [before],
  },
  {
    name: "an open regexp group with a unique closing slash preserves both declarations",
    source: "const r = /()/;",
    remove: ")",
    kept: both,
  },
  {
    name: "a missing group name in a reference shows and preserves both declarations",
    source: "const r = /(?<n>a)\\k<n>/u;",
    remove: "k<n>",
    insert: "k<>",
    kept: both,
  },
  {
    name: "a missing property name shows and preserves both declarations",
    source: "const r = /\\p{L}/u;",
    remove: "{L}",
    insert: "{}",
    kept: both,
  },
  {
    name: "a space inside a group marker preserves both declarations",
    source: "const r = /(?:a)b/;",
    remove: "?:",
    insert: "? :",
    kept: both,
  },
  {
    name: "a group containing a slash in a class recovers after repair",
    source: "const r = /([a/b])/;",
    remove: ")",
    kept: [],
  },
  {
    name: "a line break after an unfinished character class preserves both declarations",
    source: "const r = /[/[/[]/;",
    remove: "]/",
    kept: both,
  },
  {
    name: "an unfinished character class on the same line preserves the preceding declaration",
    source: "const r = /[/[/[]/;",
    remove: "]/",
    separator: " ",
    kept: [before],
  },
];

function assertKept(tree, source, kept) {
  const [root, ...children] = tree.split(/\r?\n {2}(?=\()/);
  if (kept.length) assert.match(root, /^\(source_file /);
  for (const declaration of kept) {
    const prefix = source.slice(0, source.indexOf(declaration)).split("\n");
    const row = prefix.length - 1;
    const start = prefix.at(-1).length;
    const range = `[${row}, ${start}] - [${row}, ${start + declaration.length}]`;
    const child = children.find((text) =>
      text.startsWith(`(lexical_declaration ${range}`),
    );
    assert.ok(child, `${declaration}\n${tree}`);
    assert.doesNotMatch(child, /\((?:ERROR|MISSING)\b/);
  }
}

test("the CLI checks TypeScript declaration boundaries and restores the original CST", async (t) => {
  using runner = createTreeSitter();
  const args = [
    "parse",
    "--lib-path",
    buildParser(runner),
    "--lang-name",
    "typescript",
  ];
  function parse(input, status, ...options) {
    const result = runner.run([...args, ...options], {
      input,
      timeout: parseTimeoutMs,
    });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stderr || result.stdout);
    if (status === 1) assert.match(result.stdout, /\((?:ERROR|MISSING)\b/);
    else assert.match(result.stdout, /source_file/);
    return result.stdout.split(/\r?\nstdin\b/)[0].trim();
  }

  for (const {
    name,
    source,
    remove,
    insert = "",
    separator = "\n",
    kept,
  } of cases) {
    await t.test(name, () => {
      const initial = [before, source, after].join(separator);
      const index = source.lastIndexOf(remove);
      assert.notEqual(index, -1);
      const start = before.length + separator.length + index;
      const damaged =
        initial.slice(0, start) + insert + initial.slice(start + remove.length);
      const change = `${start} ${remove.length} ${insert}`;
      const repair = `${start} ${insert.length} ${remove}`;
      const expected = parse(initial, 0, "--cst");
      const fresh = parse(damaged, 1, "--cst");
      assert.equal(parse(damaged, 1, "--cst"), fresh);
      assertKept(parse(damaged, 1), damaged, kept);
      assertKept(parse(initial, 1, "--edits", change), damaged, kept);
      assert.equal(
        parse(initial, 0, "--cst", "--edits", change, repair),
        expected,
      );
    });
  }

  await t.test(
    "an error that one hidden token would complete is visible",
    () => {
      for (const source of [
        ";throw",
        "do a;(x)",
        "class C { @super\n x }",
        "/(?<>a)/",
        "/\\p{=Greek}/u",
      ])
        parse(source, 1);
    },
  );
});
