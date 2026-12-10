import { readFileSync } from "node:fs";
import { captionStats } from "./caption.mjs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node stats.mjs <caption text file>");
  process.exit(2);
}
const s = captionStats(readFileSync(file, "utf8"));
console.log(`characters ${s.characters}`);
console.log(`hashtags ${s.hashtags.length}${s.hashtags.length ? ": " + s.hashtags.join(" ") : ""}`);
console.log(`mentions ${s.mentions.length}${s.mentions.length ? ": " + s.mentions.join(" ") : ""}`);
console.log(`repeated hashtags ${s.repeated.length ? s.repeated.join(" ") : "none"}`);
