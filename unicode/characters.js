import data from "./properties.json" with { type: "json" };
import { mergeRanges, withCharacters } from "./ranges.js";

export const lineTerminators = [
  [0x0a, 0x0a],
  [0x0d, 0x0d],
  [0x2028, 0x2029],
];
export const whitespace = mergeRanges([
  ...data.languages.typescript.properties.Space_Separator,
  ...lineTerminators,
  [0x09, 0x09],
  [0x0b, 0x0c],
  [0x85, 0x85],
  [0x200b, 0x200b],
  [0xfeff, 0xfeff],
]);

function identifiers({ ID_Start, ID_Continue }) {
  return {
    start: withCharacters(ID_Start, { add: "$_" }),
    continuation: withCharacters(ID_Continue, { add: "$" }),
  };
}

export const typescript = identifiers(data.languages.typescript.properties);
export const regexp = identifiers(data.languages.js_regex.properties);
