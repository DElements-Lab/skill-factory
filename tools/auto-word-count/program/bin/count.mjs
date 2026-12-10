import { readFileSync } from "node:fs";
import { words } from "./words.mjs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node count.mjs <text file>");
  process.exit(2);
}
console.log(words(readFileSync(file, "utf8")));
