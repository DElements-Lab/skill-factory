#!/usr/bin/env node
// Skills to Gemini web (docs/gemini-web-skills.md §4, P1): builds the skill library of every department in
// config/gemini.json from the catalog and the checkouts it was built from, and with --push rewrites the department's
// Drive file when its bytes changed. The Gemini skill of a department reads that file, so staff get the new text with
// no click. Run by bin/cloud-catalog.sh (mode write) right after the catalog is built.
// Usage: node bin/gemini-sync.mjs --catalog <dir> --out <dir> [--push] [--key <service account json>]
//          [--gemini <gemini.json>] [--config <factory.json>] <repo>=<dir>...
//   --out: <skill>-library.md and <skill>/SKILL.md per department, and gemini-report.json.
//   --push: needs --key; the service account must be an Editor of the files. A library without a fileId is only built.
//   A library that would lose every skill it has is not pushed (a repo not read, a broken review): the run fails.
// Exit: 0 done, 1 a library failed (the others are still done), 2 usage.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadCriteria, reviewCatalog } from "../lib/bapm.mjs";
import { duplicatePairs, readRows } from "../lib/catalog.mjs";
import { loadRules } from "../lib/checks.mjs";
import { driveSession } from "../lib/drive.mjs";
import { libraryFile, loadGeminiConfig, renderEntry, renderLibrary } from "../lib/gemini.mjs";
import { readGraph } from "../lib/graph.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "usage: gemini-sync.mjs --catalog <dir> --out <dir> [--push --key <file>] [--gemini <json>] [--config <json>] <repo>=<dir>...";
const SCOPE = "https://www.googleapis.com/auth/drive";
const TIMEOUT_MS = 60000;
const md5 = (b) => createHash("md5").update(b).digest("hex");

/** Rows with the rule review of this run (the catalog's own review may be a run old), from the texts in the checkouts. */
function reviewed(rows, dir, texts, factory, configFile) {
  const calls = new Map();
  const graph = readGraph(dir);
  for (const n of graph.nodes) if (n.kind === "artefact") calls.set(n.id.slice("artefact:".length), []);
  for (const e of graph.edges) if (e.kind === "calls") calls.get(e.from.slice("artefact:".length))?.push(e.to);
  return reviewCatalog(rows, {
    criteria: loadCriteria(readFileSync(join(ROOT, "config/review-criteria.json"), "utf8")), now: new Date(), texts, calls, issues: new Map(),
    rules: loadRules(readFileSync(resolve(dirname(configFile), "..", factory.rulesFile ?? "config/rules.tsv"), "utf8")), duplicates: duplicatePairs(rows),
  }).rows;
}

export async function main(argv, { fetchFn = fetch, log = console.log } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    catalog: { type: "string" }, out: { type: "string" }, push: { type: "boolean" }, key: { type: "string" },
    gemini: { type: "string", default: join(ROOT, "config/gemini.json") }, config: { type: "string", default: join(ROOT, "config/factory.json") } } });
  const roots = new Map(positionals.map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]));
  if (!values.catalog || !values.out || !positionals.length || positionals.some((p) => p.indexOf("=") < 1) || (values.push && !values.key)) {
    console.error(USAGE);
    return 2;
  }
  const factory = JSON.parse(readFileSync(values.config, "utf8"));
  const cfg = loadGeminiConfig(readFileSync(values.gemini, "utf8"), factory.departments);
  const rows = readRows(values.catalog);
  const texts = new Map();
  for (const r of rows) {
    const file = roots.has(r.repo) ? join(roots.get(r.repo), r.path) : null;
    texts.set(r.id, file && existsSync(file) ? readFileSync(file, "utf8") : null);
  }
  const checked = reviewed(rows, values.catalog, texts, factory, resolve(values.config));
  const unread = new Set(rows.filter((r) => r.status === "released" && texts.get(r.id) === null).map((r) => r.repo));

  const drive = values.push ? await driveSession({ keyFile: values.key, scope: SCOPE, timeoutMs: TIMEOUT_MS, fetchFn }) : null;
  const report = [];
  for (const lib of cfg.libraries) {
    const row = { department: lib.department, skill: lib.skill, fileId: lib.fileId, skills: [], left: [], status: "built", error: null };
    report.push(row);
    try {
      const { text, skills, left } = renderLibrary(lib, checked, texts, cfg);
      const body = Buffer.from(text, "utf8");
      Object.assign(row, { skills, left, bytes: body.length, md5: md5(body) });
      mkdirSync(join(values.out, lib.skill), { recursive: true });
      writeFileSync(join(values.out, libraryFile(lib)), body);
      writeFileSync(join(values.out, lib.skill, "SKILL.md"), renderEntry(lib, cfg));
      if (!drive) continue;
      if (!lib.fileId) {
        row.status = "no Drive file yet";
        continue;
      }
      // Skills of a repo not read this run would silently vanish from the file: keep the file as it is.
      const gone = checked.filter((r) => (r.department === lib.department || cfg.shared.includes(r.department)) && unread.has(r.repo));
      if (gone.length && (factory.waiting ?? []).includes(lib.department)) {
        row.status = "waiting for the read App, the Drive file is kept as it is";
        continue;
      }
      if (gone.length) throw new Error(`${[...new Set(gone.map((r) => r.repo))].join(", ")} not read this run: the Drive file is kept as it is`);
      if (!skills.length) throw new Error("no skill left: the Drive file is kept as it is");
      const meta = await drive.fileMeta(lib.fileId);
      if (meta.trashed) throw new Error("the Drive file is in the trash");
      if (meta.md5Checksum === row.md5) row.status = "unchanged";
      else {
        const after = await drive.replace(lib.fileId, body, "text/markdown");
        if (after.md5Checksum !== row.md5) throw new Error("Drive holds other bytes than the ones sent");
        row.status = "written";
      }
    } catch (err) {
      [row.status, row.error] = ["failed", String(err.message).slice(0, 200)];
    }
  }
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "gemini-report.json"), `${JSON.stringify(report, null, 2)}\n`);
  for (const r of report) log(`${r.status === "failed" ? "FAILED " : ""}gemini ${r.department}: ${r.skills.length} skills, ${r.bytes ?? 0} bytes, ${r.status}${r.error ? `: ${r.error}` : ""}; left out ${r.left.length}`);
  return report.some((r) => r.status === "failed") ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    console.error(`gemini-sync: ${err.message}`);
    process.exitCode = 1;
  });
}
