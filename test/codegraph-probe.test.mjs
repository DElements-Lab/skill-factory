// K0 (SKILL-FACTORY.md §3.3.1): the CodeGraph probe reads a db it did not make, and its pipeline holds no secret.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { describeDb } from "../bin/codegraph-probe.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("describeDb: tables with schema and rows; nodes and edges exported as JSON lines; db left unchanged", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-k0-"));
  const file = join(dir, "codegraph.db");
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE nodes (id INTEGER PRIMARY KEY, kind TEXT, name TEXT, body BLOB);
    CREATE TABLE edges (source INTEGER, target INTEGER, kind TEXT);
    CREATE TABLE "odd name" (x INTEGER);
    CREATE VIEW callers AS SELECT target FROM edges;
    INSERT INTO nodes VALUES (1, 'function', 'main', x'0102'), (2, 'function', 'helper', NULL);
    INSERT INTO edges VALUES (1, 2, 'calls');`);
  db.close();
  const before = readFileSync(file);
  const out = mkdtempSync(join(tmpdir(), "sf-k0-out-"));
  const r = await describeDb(file, out);
  const byName = Object.fromEntries(r.tables.map((t) => [t.name, t]));
  assert.equal(byName.nodes.rows, 2);
  assert.equal(byName.edges.rows, 1);
  assert.equal(byName.callers.type, "view");
  assert.match(byName.nodes.sql, /^CREATE TABLE nodes \(id INTEGER PRIMARY KEY/);
  assert.equal(byName["odd name"].rows, null, "a name that is not a plain identifier is listed, never put in a query");
  assert.deepEqual(r.columns.nodes, ["id", "kind", "name", "body"]);
  assert.deepEqual(r.exported, { nodes: 2, edges: 1 });
  assert.deepEqual(readdirSync(out).sort(), ["edges.jsonl", "nodes.jsonl"]);
  const lines = readFileSync(join(out, "nodes.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines[0], { id: 1, kind: "function", name: "main", body: "<2 bytes>" });
  assert.deepEqual(readFileSync(file), before, "opened read-only");
});

test("sf_probe.yaml, stage codegraph (was sf_k0): the Macs' pinned version, integrity checked first, no secret, no token left, telemetry off", () => {
  const all = readFileSync(join(ROOT, ".harness", "sf_probe.yaml"), "utf8");
  const yaml = all.slice(all.indexOf("        identifier: codegraph"), all.indexOf("        identifier: net"));
  assert.ok(yaml.length > 500, "stage codegraph found");
  assert.doesNotMatch(yaml, /<\+secrets|<\+trigger/);
  assert.match(yaml, /^\s+CG_VERSION: 1\.6\.2$/m);
  assert.match(yaml, /^\s+CG_INTEGRITY: sha512-\S{80,}$/m);
  assert.match(yaml, /^\s+CG_LINUX_INTEGRITY: sha512-\S{80,}$/m);
  assert.ok(yaml.indexOf("npm view") < yaml.indexOf("npm install -g"), "metadata checked before install");
  assert.match(yaml, /npm install -g --prefix "\$w\/npm" --ignore-scripts .*"@colbymchenry\/codegraph@\$CG_VERSION"$/m);
  assert.match(yaml, /^\s+CODEGRAPH_TELEMETRY: "0"$/m);
  assert.match(yaml, /^\s+DO_NOT_TRACK: "1"$/m);
  assert.match(yaml, /^\s+rm -f "\$HOME\/\.netrc"$/m);
  assert.match(yaml, /^\s+git config --local --unset-all 'http\.https:\/\/github\.com\/\.extraheader' \|\| true$/m);
  assert.doesNotMatch(yaml, /\bgit push\b|--publish|--record/);
  assert.doesNotMatch(yaml, /\t/, "YAML takes no tabs");
});
