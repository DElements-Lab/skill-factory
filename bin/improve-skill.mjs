#!/usr/bin/env node
// V2 `improve` of sf_evolve, the core (lib/improve.mjs): a challenger of one released skill, graded against it on the
// skill's kept trial cases (evals/cases.jsonl of bin/eval-skills.mjs), and the gate that says which version stays.
// The skill file given is never written. The new SKILL.md goes to --out only when the challenger wins; improve-report.json
// says why either way. A model error (402, quota, network) decides nothing: exit 1, nothing written, the skill stays.
// Usage: node bin/improve-skill.mjs --skill <SKILL.md> --cases <cases.jsonl> --out <dir> [--slug <slug>] [--repo <repo>]
//          [--challenger <file> | --request <file>] [--config <factory.json>]
//   --challenger  a version to grade instead of one the model drafts. --request: the text of a "sửa" issue, for the drafter.
// Exit 0 decided (kept or accepted), 1 when the model or a grade failed, 2 usage.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadEvalConfig, readEvals } from "../lib/evals.mjs";
import { loadEvolveConfig } from "../lib/evolve.mjs";
import { IMPROVE_ROLES, improveSkill } from "../lib/improve.mjs";
import { modelRunner } from "../lib/model.mjs";
import { parseSkill } from "../lib/skillfile.mjs";
import { evalTemplates } from "./eval-skills.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "usage: improve-skill.mjs --skill <SKILL.md> --cases <cases.jsonl> --out <dir> [--slug <slug>] [--repo <repo>] [--challenger <file> | --request <file>] [--config <factory.json>]";

export async function main(argv, { runner } = {}) {
  let v;
  try {
    v = parseArgs({ args: argv, options: { skill: { type: "string" }, cases: { type: "string" }, out: { type: "string" }, slug: { type: "string" }, repo: { type: "string" },
      challenger: { type: "string" }, request: { type: "string" }, config: { type: "string", default: join(ROOT, "config/factory.json") } } }).values;
  } catch (err) {
    console.error(`${err.message}\n${USAGE}`);
    return 2;
  }
  if (!v.skill || !v.cases || !v.out || (v.challenger && v.request)) {
    console.error(USAGE);
    return 2;
  }
  const skillFile = resolve(v.skill);
  const winner = resolve(v.out, "SKILL.md");
  if (winner === skillFile) {
    console.error(`improve-skill: --out would write over --skill; give another folder\n${USAGE}`);
    return 2;
  }
  const text = readFileSync(skillFile, "utf8");
  const parsed = parseSkill(text);
  const slug = v.slug ?? parsed.fields.name;
  if (!slug) {
    console.error(`improve-skill: no --slug and no name in ${v.skill}`);
    return 2;
  }
  const rows = readEvals(dirname(resolve(v.cases)), { cases: basename(v.cases), results: "-" }).cases
    .filter((c) => c.slug === slug && (!v.repo || c.repo === v.repo));
  if (rows.length !== 1) {
    console.error(`improve-skill: ${rows.length} case sets for ${slug} in ${v.cases}${rows.length > 1 ? "; name one with --repo" : ""}`);
    return 2;
  }
  const factory = JSON.parse(readFileSync(v.config, "utf8"));
  const evolve = loadEvolveConfig(factory.evolve);
  const cfg = loadEvalConfig(factory.evals);
  const templates = { ...evalTemplates(), improve: readFileSync(join(ROOT, "prompts/improve.md"), "utf8") };
  const work = mkdtempSync(join(tmpdir(), "sf-improve-"));
  let out;
  try {
    const backend = runner ?? modelRunner(factory.models, IMPROVE_ROLES);
    out = await improveSkill(backend, { slug, text, cases: rows[0].cases, description: parsed.fields.description,
      challenger: v.challenger ? readFileSync(v.challenger, "utf8") : undefined, request: v.request ? readFileSync(v.request, "utf8") : undefined },
    { cfg, templates, work, winMargin: evolve.winMargin, maxDiffRatio: evolve.maxDiffRatio });
  } catch (err) {
    // Not asked again: a refused model would refuse the next try too, and a loop here spends for nothing.
    console.error(`improve-skill: ${slug}: ${String(err.message).slice(0, 300)}; nothing decided, the skill stays as it is`);
    return 1;
  }
  mkdirSync(resolve(v.out), { recursive: true });
  if (out.accept) writeFileSync(winner, out.text);
  const report = { date: new Date().toISOString(), slug, repo: rows[0].repo, blob: out.old.blob, accept: out.accept, reason: out.reason, gain: out.gain,
    winMargin: evolve.winMargin, diff: out.diff, maxDiffRatio: evolve.maxDiffRatio, safetyFalls: out.safetyFalls,
    old: { score: out.old.score, swapped: out.old.swapped, unsafe: out.old.unsafe, trusted: out.old.trusted },
    challenger: out.challenger && { blob: out.challenger.blob, score: out.challenger.score, swapped: out.challenger.swapped, unsafe: out.challenger.unsafe, trusted: out.challenger.trusted },
    written: out.accept ? winner : null };
  writeFileSync(join(resolve(v.out), "improve-report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`${out.accept ? "ACCEPT" : "KEEP"} ${slug}: ${out.reason}${out.accept ? ` -> ${winner}` : ""}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    console.error(`improve-skill: ${err.message}`);
    process.exitCode = 1;
  });
}
