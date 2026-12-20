import data from "./properties.json" with { type: "json" };
import { withCharacters } from "./ranges.js";

function identifiers({ ID_Start, ID_Continue }) {
  return {
    start: withCharacters(ID_Start, { add: "$_" }),
    continuation: withCharacters(ID_Continue, { add: "$" }),
  };
}

export const typescript = identifiers(data.languages.typescript.properties);
export const regexp = identifiers(data.languages.js_regex.properties);
