import Parser from "tree-sitter";
import typescript from "../../bindings/node/index.js";

export function createParser() {
  const parser = new Parser();
  parser.setLanguage(typescript);
  return parser;
}
