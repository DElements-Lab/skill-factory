#!/usr/bin/env node
// K0 of SKILL-FACTORY.md (§3.3.1): does CodeGraph, the version the Macs pin, run in the Cloud image, and what does it
// leave? Indexes two samples, a skill folder holding only SKILL.md and a small tool of this repo's own code, and for each
// reports the seconds `codegraph init` took, the size of .codegraph/codegraph.db, its tables (schema and row counts), and
// whether its nodes and edges export as JSON lines. Reads and writes only under --out; sends nothing anywhere.
// Usage: node bin/codegraph-probe.mjs --cg <codegraph binary> --out <empty dir>
// Exit: 0 report written (whatever CodeGraph did) · 2 bad arguments.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// The tool sample: plain Node modules of this repository, so nothing private leaves the run (the report holds counts).
const TOOL_FILES = ["bin/graph.mjs", "lib/graph.mjs", "lib/skillfile.mjs"];
const SKILL_FILE = "prompts/reviewer.md"; // a Markdown sample: this repository keeps no skill of its own
const IDENT_RE = /^[A-Za-z_][\w]*$/;

/**
 * The tables of a CodeGraph database, and its nodes and edges written as JSON lines when it has such tables.
 * @param {string} dbPath  a SQLite file, opened read-only
 * @param {string | null} exportDir  where `<table>.jsonl` goes for the node and edge tables; null to only count
 * @returns {Promise<{ tables: { name: string, type: string, sql: string, rows: number | null, error?: string }[],
 *   exported: Record<string, number>, columns: Record<string, string[]> }>}
 */
export async function describeDb(dbPath, exportDir = null) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') ORDER BY name").all()
      .map((t) => ({ name: String(t.name), type: String(t.type), sql: String(t.sql ?? "").replace(/\s+/g, " ").slice(0, 600), rows: null }));
    for (const t of tables) {
      if (!IDENT_RE.test(t.name)) continue;
      try {
        t.rows = Number(db.prepare(`SELECT count(*) AS n FROM "${t.name}"`).get().n);
      } catch (err) {
        t.error = String(err?.message ?? err).slice(0, 200);
      }
    }
    const exported = {};
    const columns = {};
    // The graph proper: tables named like nodes or edges (CodeGraph's own names are not documented, hence the probe).
    for (const t of tables.filter((x) => x.type === "table" && x.rows !== null && /^(nodes?|edges?)$/i.test(x.name))) {
      columns[t.name] = db.prepare(`PRAGMA table_info("${t.name}")`).all().map((c) => String(c.name));
      if (!exportDir) continue;
      const lines = db.prepare(`SELECT * FROM "${t.name}"`).all().map((row) => JSON.stringify(row, (_k, v) => (
        typeof v === "bigint" ? Number(v) : v instanceof Uint8Array ? `<${v.length} bytes>` : v)));
      writeFileSync(join(exportDir, `${t.name}.jsonl`), lines.length ? `${lines.join("\n")}\n` : "");
      exported[t.name] = lines.length;
    }
    return { tables, exported, columns };
  } finally {
    db.close();
  }
}

function run(cg, args, cwd) {
  const started = Date.now();
  const r = spawnSync(cg, args, { cwd, encoding: "utf8", timeout: 10 * 60_000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, CODEGRAPH_TELEMETRY: "0", DO_NOT_TRACK: "1", CODEGRAPH_NO_DAEMON: "1" } });
  const tail = (s) => String(s ?? "").trim().split("\n").slice(-8).join("\n").slice(-1500);
  return { args: args.join(" "), status: r.status, signal: r.signal ?? null, error: r.error ? String(r.error.message) : null,
    seconds: Math.round((Date.now() - started) / 100) / 10, stdout: tail(r.stdout), stderr: tail(r.stderr) };
}

async function probe(cg, out) {
  const samples = { skill: [SKILL_FILE], tool: TOOL_FILES };
  const report = { codegraph: run(cg, ["--version"], out), samples: {} };
  for (const [name, files] of Object.entries(samples)) {
    const dir = join(out, name);
    for (const f of files) {
      mkdirSync(dirname(join(dir, name === "skill" ? "SKILL.md" : f)), { recursive: true });
      copyFileSync(join(ROOT, f), join(dir, name === "skill" ? "SKILL.md" : f));
    }
    // 1.6.2 has no --local-only (newer READMEs list it); the samples are not git repositories, so nothing needs it.
    const s = { files: files.length, init: run(cg, ["init", "--yes"], dir) };
    s.status = run(cg, ["status", "--json"], dir);
    const db = join(dir, ".codegraph", "codegraph.db");
    s.codegraphDir = existsSync(join(dir, ".codegraph")) ? readdirSync(join(dir, ".codegraph")) : null;
    if (existsSync(db)) {
      s.dbBytes = statSync(db).size;
      const exportDir = join(out, `${name}-export`);
      mkdirSync(exportDir, { recursive: true });
      try {
        Object.assign(s, await describeDb(db, exportDir));
      } catch (err) {
        s.dbError = String(err?.message ?? err).slice(0, 300);
      }
    }
    report.samples[name] = s;
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const cg = arg("--cg");
  const out = arg("--out");
  if (!cg || !out) {
    console.error("usage: node bin/codegraph-probe.mjs --cg <codegraph binary> --out <empty dir>");
    process.exit(2);
  }
  mkdirSync(out, { recursive: true });
  const report = await probe(resolve(cg), resolve(out));
  writeFileSync(join(out, "k0-report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}
