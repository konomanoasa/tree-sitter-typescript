import { readFileSync, writeFileSync } from "node:fs";
import { mergeRanges } from "../unicode/ranges.js";

const output = new URL("../unicode/properties.json", import.meta.url);

async function readUcd(source) {
  const response = await fetch(source, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${source} returned ${response.status}`);
  const text = await response.text();
  const name = source.split("/").at(-1).slice(0, -4);
  const [version] = source.match(/\d+\.\d+\.\d+/);
  const header = `# ${name}-${version}.txt`;
  if (!text.startsWith(header) || !/#\s*EOF$/.test(text.trimEnd()))
    throw new Error(`Invalid or incomplete UCD data from ${source}`);
  return text;
}

function propertyRanges(text, property) {
  const pattern = /^([0-9A-F]+)(?:\.\.([0-9A-F]+))?[ \t]*;[ \t]*([^#\r\n]+)/gm;
  const ranges = [];
  for (const [, lo, hi = lo, name] of text.matchAll(pattern)) {
    if (property.test(name.trim()))
      ranges.push([Number.parseInt(lo, 16), Number.parseInt(hi, 16)]);
  }
  if (!ranges.length) throw new Error(`Missing UCD property ${property}`);
  return mergeRanges(ranges);
}

async function language(version, { spaces = false } = {}) {
  const ucd = `https://www.unicode.org/Public/${version}/ucd`;
  const sources = [`${ucd}/DerivedCoreProperties.txt`];
  if (spaces) sources.push(`${ucd}/extracted/DerivedGeneralCategory.txt`);
  const [core, categories] = await Promise.all(sources.map(readUcd));
  const properties = {
    ID_Continue: propertyRanges(core, /^ID_Continue$/),
    ID_Start: propertyRanges(core, /^ID_Start$/),
  };
  if (spaces) properties.Space_Separator = propertyRanges(categories, /^Zs$/);
  return { version, sources, properties };
}

const check = process.argv[2] === "--check";
if (process.argv.length !== (check ? 3 : 2))
  throw new Error("Usage: node scripts/generate-unicode.js [--check]");

const [js_regex, typescript] = await Promise.all([
  language("18.0.0"),
  language("15.1.0", { spaces: true }),
]);
const data = { languages: { js_regex, typescript } };
const json = JSON.stringify(data, null, 2).replace(
  /\[\n +([0-9]+(?:,\n +[0-9]+)*)\n +\]/g,
  (_, row) => `[${row.replaceAll(/,\n +/g, ", ")}]`,
);
const generated = `${json}\n`;
if (check) {
  if (readFileSync(output, "utf8") !== generated)
    throw new Error(
      "unicode/properties.json is stale. Run npm run generate:unicode.",
    );
} else writeFileSync(output, generated);
