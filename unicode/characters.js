import data from "./properties.json" with { type: "json" };
import { characterClass, withCharacters } from "./ranges.js";

export const identifierStart = withCharacters(data.properties.ID_Start, {
  add: "$_",
});
export const identifierContinue = withCharacters(data.properties.ID_Continue, {
  add: "$\u200c\u200d",
});

function regexIdentifierCharacters(ranges) {
  return String.raw`[${characterClass(ranges)}&&[\u{0}-\u{ffff}]]`;
}

export const regexIdentifierStart = regexIdentifierCharacters(
  data.properties.ID_Start,
);
export const regexIdentifierContinue = regexIdentifierCharacters(
  data.properties.ID_Continue,
);
