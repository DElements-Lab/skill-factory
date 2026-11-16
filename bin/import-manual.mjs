#!/usr/bin/env node
// Stage skill drafts through the script layers. Nothing is pushed: a passing skill lands in
// <out>/<target>/skills/<group>/<slug>/ (SKILL.md + PROVENANCE.md), a refused one in <out>/refused/<slug>[-n]/, and
// <out>/report.json lists every draft. The AI layers (4, 5) and publishing come later.
// Usage: node bin/import-manual.mjs <drafts-dir> --out <new-or-empty-dir> [--config <factory.json>] [--origin <origin>]
//   --origin  "manual-import" (default: hand-written or taken from GitHub) or "generated" (rendered from an AI card by
//             draft-skills): a generated skill linking outside github.com is refused, not only noted for the reviewer
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { githubRepos, normalise, parseSkill, sha256, SLUG_RE } from "../lib/skillfile.mjs";
import { loadRejected, loadRules, removeRejectedLines, scanSkill } from "../lib/checks.mjs";
import { loadRoutes, route } from "../lib/route.mjs";
import { renderProvenance } from "../lib/provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Same order as the trusted validator's 1 MB limit, but drafts are text: anything near it is not a skill and would
// only slow the text rules down.
const MAX_DRAFT_BYTES = 256 * 1024;
const die = (msg, code = 1) => {
  console.error(`ERROR ${msg}`);
  process.exit(code);
};
const option = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};

/** Validate the config at the boundary so a typo stops the run instead of weakening a check. */
function loadConfig(path) {
  const c = JSON.parse(readFileSync(path, "utf8"));
  const isList = (v) => Array.isArray(v) && v.every((x) => typeof x === "string" && x);
  if (!c.targets || typeof c.targets !== "object" || !Object.keys(c.targets).length) die("config: targets missing");
  if (!Object.hasOwn(c.targets, "common")) die('config: targets must include "common"');
  if (!SLUG_RE.test(c.autoGroup ?? "")) die("config: autoGroup must be a lowercase slug");
  for (const k of ["rejectedFile", "routingFile", "rulesFile"]) if (typeof c[k] !== "string") die(`config: ${k} missing`);
  for (const k of ["allowedMetadataKeys", "allowedCodeLanguages"]) if (!isList(c[k])) die(`config: ${k} must be a list of strings`);
  return c;
}

/** First free directory: base, base-2, base-3, ... so two drafts never overwrite each other's evidence. */
function freeDir(base) {
  let dir = base;
  for (let n = 2; existsSync(dir); n++) dir = `${base}-${n}`;
  return dir;
}

const ORIGINS = ["manual-import", "generated"];
const draftsDir = process.argv[2];
const out = option("--out");
const origin = process.argv.includes("--origin") ? option("--origin") : "manual-import"; // a bare --origin is refused below
if (!draftsDir || draftsDir.startsWith("--") || !out) die("usage: import-manual.mjs <drafts-dir> --out <dir> [--config <file>] [--origin <origin>]", 2);
if (!ORIGINS.includes(origin)) die(`--origin must be one of ${ORIGINS.join(", ")}`, 2);
if (!existsSync(draftsDir) || !statSync(draftsDir).isDirectory()) die(`drafts directory not found: ${draftsDir}`, 2);
if (existsSync(out) && readdirSync(out).length) die(`output directory is not empty: ${out}`, 2);

const config = loadConfig(option("--config") ?? join(ROOT, "config/factory.json"));
let rejected;
try {
  rejected = loadRejected(readFileSync(resolve(ROOT, config.rejectedFile), "utf8"), config.rejectedFile);
} catch (err) {
  die(err.message);
}
const routes = loadRoutes(readFileSync(resolve(ROOT, config.routingFile), "utf8"));
for (const r of routes) if (!Object.hasOwn(config.targets, r.target)) die(`routing table names unknown target "${r.target}"`);
const rules = loadRules(readFileSync(resolve(ROOT, config.rulesFile), "utf8"));
const scanOpts = { rules, rejected, allowedMetadataKeys: config.allowedMetadataKeys, allowedCodeLanguages: config.allowedCodeLanguages };

const date = new Date().toISOString().slice(0, 10);
const results = [];
const slugsSeen = new Set();
mkdirSync(out, { recursive: true });
try {
  const files = readdirSync(draftsDir).filter((f) => f.toLowerCase().endsWith(".md")).sort();
  for (const file of files) {
    try {
      const path = join(draftsDir, file);
      if (!statSync(path).isFile()) {
        results.push({ file, status: "not-a-skill", reason: "not a regular file" });
        continue;
      }
      if (statSync(path).size > MAX_DRAFT_BYTES) {
        results.push({ file, status: "refused", reason: `file over ${MAX_DRAFT_BYTES} bytes` });
        continue;
      }
      const raw = readFileSync(path, "utf8");
      const skill = parseSkill(normalise(raw));
      if (!skill.ok || !skill.fields.name) {
        results.push({ file, status: "not-a-skill", reason: "no frontmatter with a name" });
        continue;
      }
      const { body, removed } = removeRejectedLines(skill.body, rejected);
      const text = skill.head + body;
      const scan = scanSkill(skill, text, { origin, ...scanOpts });
      const slug = skill.fields.name;
      if (slugsSeen.has(slug)) scan.fails.push({ rule: "another draft in this run has the same name", count: 1, sample: [slug] });
      slugsSeen.add(slug);
      const where = route(skill.fields, body, routes);
      const repos = githubRepos(text);
      const status = scan.fails.length ? "refused" : "staged";
      const dirName = SLUG_RE.test(slug) ? slug : "invalid-name";
      const dir = freeDir(status === "refused"
        ? join(out, "refused", dirName)
        : join(out, where.target ?? "unrouted", "skills", config.autoGroup, dirName));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SKILL.md"), text);
      writeFileSync(join(dir, "PROVENANCE.md"), renderProvenance({
        slug, origin, source: file, sourceSha256: sha256(raw), date, removed, scan, route: where, repos,
      }));
      results.push({
        file, slug, status, target: where.target, route: where.method, dir: relative(resolve(out), dir),
        removedRepos: removed.flatMap((r) => r.repos), fails: scan.fails.map((f) => f.rule), warns: scan.warns.map((f) => f.rule),
        repos: repos.length,
      });
    } catch (err) {
      results.push({ file, status: "error", reason: String(err?.message ?? err).slice(0, 200) });
    }
  }
} finally {
  writeFileSync(join(out, "report.json"), `${JSON.stringify({ date, drafts: draftsDir, results }, null, 2)}\n`);
}

for (const r of results) {
  const detail = r.reason ?? `target=${r.target ?? "-"} (${r.route}) removed=${r.removedRepos.length} repos=${r.repos}`
    + `${r.fails.length ? ` fails=[${r.fails.join("; ")}]` : ""}${r.warns.length ? ` warns=[${r.warns.join("; ")}]` : ""}`;
  console.log(`${r.status.padEnd(11)} ${r.slug ?? r.file}: ${detail}`);
}
if (results.some((r) => r.status === "error")) process.exitCode = 1;
