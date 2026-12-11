// The factory runs on Harness Cloud only (user, 11/12): nothing outside legacy/ calls the old Mac runtime, and the files
// that still name OpenClaw are exactly the ones docs/legacy.md gives a reason for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = new Set([".git", "node_modules", "legacy", "worktrees"]);
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (SKIP.has(e.name) ? []
  : e.isDirectory() ? files(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : []));

test("OpenClaw is named only in the files docs/legacy.md lists with a reason", () => {
  const listed = [...readFileSync(join(ROOT, "docs/legacy.md"), "utf8").split("## File còn chữ")[1].matchAll(/^\| (`[^|]+`) \|/gm)]
    .flatMap((m) => [...m[1].matchAll(/`([^`]+)`/g)].map((x) => x[1])).sort();
  const naming = files(ROOT).filter((f) => /openclaw/i.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f).replace(/\\/g, "/")).sort();
  assert.deepEqual(naming, listed);
});

test("no code imports from legacy/", () => {
  for (const f of files(ROOT).filter((x) => /\.(mjs|sh|yaml)$/.test(x) && !x.endsWith("legacy.test.mjs"))) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /legacy\/(openclaw|factory-mac)/, f);
  }
});
