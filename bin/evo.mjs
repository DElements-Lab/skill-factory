#!/usr/bin/env node
// sf_evo: the company's Evo by rule, no model (lib/evo.mjs, docs/signals.md).
// Usage: node bin/evo.mjs report --signals <checkout of data/signals> --catalog <catalog dir> --out <dir>
//          writes <out>/evo-report.json and evo-report.md, prints both. No network.
//        node bin/evo.mjs issues --report <out>/evo-report.json --token <file>
//          mode write: new gap issues (capped a week) and the standing report issue, in skill-factory.
// Exit: 0 done, 1 error, 2 usage.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readRows } from "../lib/catalog.mjs";
import { buildEvoReport, evoWindow, issuesClient, renderEvoReport, syncIssues } from "../lib/evo.mjs";
import { loadSignalsConfig, readDays } from "../lib/signals.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "usage: evo.mjs report --signals <dir> --catalog <dir> --out <dir> | issues --report <file> --token <file>";

export async function run({ argv = process.argv.slice(2), fetch: f = fetch, now = Date.now(), log = console.log, error = console.error, root = ROOT } = {}) {
  let v;
  let cmd;
  try {
    const p = parseArgs({ args: argv, allowPositionals: true, options: { signals: { type: "string" }, catalog: { type: "string" },
      out: { type: "string" }, report: { type: "string" }, token: { type: "string" } } });
    [v, cmd] = [p.values, p.positionals.length === 1 ? p.positionals[0] : null];
  } catch {
    cmd = null;
  }
  const needs = { report: ["signals", "catalog", "out"], issues: ["report", "token"] }[cmd];
  if (!needs || needs.some((k) => !v[k])) {
    error(USAGE);
    return 2;
  }
  try {
    const json = (p) => JSON.parse(readFileSync(p, "utf8"));
    const config = loadSignalsConfig(json(join(root, "config/signals.json")));
    if (cmd === "report") {
      const rows = readRows(v.catalog);
      if (!rows.length) throw new Error("no catalog rows (run sf_catalog first)"); // an empty catalog would make every name a gap
      const report = buildEvoReport({ ...readDays(v.signals, config, evoWindow(config, now)), rows, config, now });
      mkdirSync(v.out, { recursive: true });
      const md = renderEvoReport(report);
      writeFileSync(join(v.out, "evo-report.json"), `${JSON.stringify(report, null, 1)}\n`);
      writeFileSync(join(v.out, "evo-report.md"), md);
      log(JSON.stringify(report));
      log(md);
      return 0;
    }
    const owner = json(join(root, "config/factory.json")).owner;
    const repo = json(join(root, "infra/account.json")).github.repo;
    const gh = issuesClient({ owner, repo, token: readFileSync(v.token, "utf8").trim(), fetch: f });
    const r = await syncIssues(gh, json(v.report), config);
    log(`issues: report #${r.report} ${r.action}; ${r.created.length} new gap(s)${r.created.map((c) => ` #${c.number} ${c.name}`).join(",")}, `
      + `${r.known} filed before, ${r.waiting} waiting for next week`);
    return 0;
  } catch (err) {
    error(`ERROR ${String(err?.message ?? err).slice(0, 400)}`);
    return 1;
  }
}

const invoked = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (invoked) process.exitCode = await run();
