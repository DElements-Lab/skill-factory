#!/usr/bin/env node
// sf_nightly on Harness Cloud (docs/workflow.md §3-§5, user's choices Q2/Q3 of 10/12): the decisions around a factory run,
// by script only. The state lives in a checkout of the `state` branch of skill-factory (published.jsonl, sources.jsonl,
// spend.jsonl, runs.jsonl); this file reads and appends to it, the pipeline pushes it.
//   plan     before the run: stop when the month's model spend reached the cap; publish only in mode publish, and not
//            after `nightly.redRunsToDry` red runs in a row (then dry until a green dry run); during the canary (no
//            factory release yet, or the first one less than `nightly.canaryDays` ago) at most `nightly.canaryMax` new
//            skills. Writes the run's factory.json and sources.json (state paths, run sizes) and prints the decision.
//   account  after the run: the model tokens of every report in --reports priced with `nightly.prices` go to
//            spend.jsonl, the run's outcome to runs.jsonl. Runs whether the factory steps passed or failed.
// Usage: node bin/nightly.mjs plan --state <dir> --out <dir> --mode dry|publish [--config <f>] [--sources <f>] [--home <dir>]
//        node bin/nightly.mjs account --state <dir> --reports <dir> --mode dry|publish --ok true|false [--config <f>]
// Exit: 0 done (plan prints one JSON line), 1 error, 2 usage.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DAY = 86_400_000;

/** Lines of a JSONL file; a missing file is empty, a broken line is skipped (an earlier run cut short). */
export function readJsonl(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
}

/** USD spent in the calendar month (UTC) of `now`. */
export function monthSpend(lines, now) {
  const month = now.toISOString().slice(0, 7);
  return lines.filter((l) => typeof l.date === "string" && l.date.startsWith(month) && Number.isFinite(l.usd))
    .reduce((s, l) => s + l.usd, 0);
}

/** True when the last `n` publish runs all failed and no green dry run came after them. */
export function redStreak(runs, n) {
  let red = 0;
  for (const r of [...runs].reverse()) {
    if (r.ok) return false;
    if (r.mode === "publish" && ++red >= n) return true;
  }
  return false;
}

/** Date of the first release the factory recorded (published.jsonl), or null. */
export function firstRelease(published) {
  const dates = published.map((p) => Date.parse(p.date ?? p.releasedAt ?? "")).filter(Number.isFinite);
  return dates.length ? new Date(Math.min(...dates)) : null;
}

export function decide({ nightly, mode, spend, runs, published, now }) {
  const capUsd = nightly.capVnd / nightly.vndPerUsd;
  const spent = monthSpend(spend, now);
  if (spent >= capUsd) return { run: false, publish: false, limit: 0, reason: "cap", spentUsd: round(spent), capUsd: round(capUsd) };
  let publish = mode === "publish";
  let reason = publish ? "publish" : "dry";
  if (publish && redStreak(runs, nightly.redRunsToDry)) { publish = false; reason = "red-streak"; }
  const first = firstRelease(published);
  // canaryDays 0: no canary at all (user's choice of 10/12, the first night publishes in bulk).
  const canary = nightly.canaryDays > 0 && (!first || now - first < nightly.canaryDays * DAY);
  return { run: true, publish, limit: canary ? nightly.canaryMax : nightly.maxNewPerRun, canary, reason,
    spentUsd: round(spent), capUsd: round(capUsd) };
}

/** Every { model, usage: { input, output } } in a report, priced per 1M tokens; an unknown model costs the dearest price. */
export function priceReport(report, prices) {
  let usd = 0;
  const dearest = Object.values(prices).reduce((m, p) => (p.in + p.out > m.in + m.out ? p : m), { in: 0, out: 0 });
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    if (typeof v.model === "string" && v.usage && typeof v.usage === "object") {
      const p = prices[v.model] ?? dearest;
      usd += ((v.usage.input ?? 0) * p.in + (v.usage.output ?? 0) * p.out) / 1e6;
      return;
    }
    for (const x of Object.values(v)) walk(x);
  };
  walk(report?.models);
  return usd;
}

const round = (n) => Math.round(n * 10000) / 10000;

/** Warnings the run should carry in runs.jsonl and the grouped message: a library select-skills could not use. */
export function runWarnings(files) {
  const out = [];
  for (const f of files.filter((p) => p.endsWith("select-report.json"))) {
    try {
      const missing = JSON.parse(readFileSync(f, "utf8"))?.library?.missing;
      if (missing) out.push(`library not used: ${String(missing).slice(0, 200)}`);
    } catch { out.push(`unreadable report ${f.split(/[\\/]/).pop()}`); }
  }
  // A source of the list (lib/adapters/) not read, or with something to say (an Audit older than its maxAgeDays, R4).
  for (const f of files.filter((p) => p.endsWith("draft-report.json"))) {
    try {
      for (const s of JSON.parse(readFileSync(f, "utf8"))?.sources ?? []) {
        if (s.error) out.push(`source ${s.id} not read: ${String(s.error).slice(0, 200)}`);
        // A folder of a hundred files may warn a hundred times; the run's own log has them all.
        out.push(...(s.warnings ?? []).slice(0, 3).map((w) => String(w).slice(0, 200)));
      }
    } catch { out.push(`unreadable report ${f.split(/[\\/]/).pop()}`); }
  }
  // Released skills below the bar of their trial cases (bin/eval-skills.mjs): a person fixes them or runs sf_revert.
  for (const f of files.filter((p) => p.endsWith("eval-report.json"))) {
    try {
      const r = JSON.parse(readFileSync(f, "utf8"));
      const below = r?.below ?? [];
      if (below.length) out.push(`below the bar of the trial cases: ${below.join(", ").slice(0, 300)}`);
      // Catalog rows whose file version the repo no longer has: sf_catalog run again fixes them.
      const missing = Array.isArray(r?.missing) ? r.missing : [];
      if (missing.length) out.push(`catalog skills not found in their repo (blob HTTP 404), run sf_catalog again: ${missing.map((m) => `${m.repo}/${m.slug}`).join(", ").slice(0, 300)}`);
    } catch { out.push(`unreadable report ${f.split(/[\\/]/).pop()}`); }
  }
  return out;
}

function reportFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...reportFiles(p));
    else if (/^(factory-report-.*|report|select-report|draft-report|eval-report)\.json$/.test(n)) out.push(p);
  }
  return out;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const { values: v } = parseArgs({ args: rest, options: { state: { type: "string" }, out: { type: "string" },
    mode: { type: "string" }, config: { type: "string" }, sources: { type: "string" }, home: { type: "string" },
    reports: { type: "string" }, ok: { type: "string" }, now: { type: "string" } } });
  if (!["plan", "account"].includes(cmd) || !v.state || !["dry", "publish"].includes(v.mode)) throw Object.assign(new Error("usage"), { code: 2 });
  const config = JSON.parse(readFileSync(v.config ?? join(ROOT, "config/factory.json"), "utf8"));
  const nightly = config.nightly;
  const now = v.now ? new Date(v.now) : new Date();
  const st = (n) => join(v.state, n);
  if (cmd === "plan") {
    if (!v.out) throw Object.assign(new Error("usage"), { code: 2 });
    const d = decide({ nightly, mode: v.mode, now, spend: readJsonl(st("spend.jsonl")), runs: readJsonl(st("runs.jsonl")),
      published: readJsonl(st("published.jsonl")) });
    const sources = JSON.parse(readFileSync(v.sources ?? join(ROOT, "config/sources.json"), "utf8"));
    const home = v.home ?? process.env.HOME;
    mkdirSync(v.out, { recursive: true });
    const runConfig = { ...config, stateFile: st("published.jsonl"), maxNewSkillsPerDay: d.limit,
      pauseFile: join(home, ".config/skill-factory/PAUSE") };
    // After the canary the run widens (R3, 10/12): nightly.afterCanary overrides the canary's source settings.
    const stage = d.canary === false && nightly.afterCanary ? { ...nightly, ...nightly.afterCanary } : nightly;
    const draft = { ...sources.draft, maxPerRun: stage.draftsPerRun, ...(stage.draftVideos === false ? { videos: false } : {}) };
    // projectTries 0: no projects this run (night of 10/12: IT is full, the other departments need videos).
    if (Number.isInteger(stage.projectTries)) draft.maxTries = { ...draft.maxTries, project: stage.projectTries };
    if (stage.projectDepartments) draft.projectDepartments = stage.projectDepartments;
    const runSources = { ...sources, stateFile: st("sources.jsonl"),
      select: { ...sources.select, maxPerRun: stage.candidatesPerRun },
      draft,
      // The corpus is the company catalog on the state branch (M2) when sf_catalog has written one; else the clones.
      corpus: existsSync(st("catalog/catalog.jsonl")) ? { ...sources.corpus, localDirs: [], targetRepos: false, catalog: st("catalog") }
        : { ...sources.corpus, localDirs: [] } };
    writeFileSync(join(v.out, "factory.json"), `${JSON.stringify(runConfig, null, 2)}\n`);
    writeFileSync(join(v.out, "sources.json"), `${JSON.stringify(runSources, null, 2)}\n`);
    console.log(JSON.stringify(d));
    return;
  }
  if (!v.reports || !["true", "false"].includes(v.ok)) throw Object.assign(new Error("usage"), { code: 2 });
  const files = reportFiles(v.reports);
  const warnings = runWarnings(files);
  const usd = files.filter((f) => !/(select|draft|eval)-report\.json$/.test(f)).reduce((s, f) => {
    try { return s + priceReport(JSON.parse(readFileSync(f, "utf8")), nightly.prices); } catch { return s; }
  }, 0);
  const date = now.toISOString();
  mkdirSync(v.state, { recursive: true });
  if (usd > 0) appendFileSync(st("spend.jsonl"), `${JSON.stringify({ date, usd: round(usd), source: "sf_nightly" })}\n`);
  const run = { date, mode: v.mode, ok: v.ok === "true", usd: round(usd), ...(warnings.length ? { warnings } : {}) };
  appendFileSync(st("runs.jsonl"), `${JSON.stringify(run)}\n`);
  console.log(JSON.stringify({ usd: run.usd, ok: run.ok, ...(warnings.length ? { warnings } : {}) }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (err) {
    console.error(err.code === 2 ? "usage: nightly.mjs plan|account --state <dir> --mode dry|publish ..." : `ERROR ${err.message}`);
    process.exit(err.code === 2 ? 2 : 1);
  }
}
