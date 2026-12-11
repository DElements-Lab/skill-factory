#!/usr/bin/env node
// sf_tool_ci (SKILL-FACTORY.md §3.5, T1): checks a tool staged in tools/auto-<name>/ (lib/tool.mjs) and releases it.
// Usage:
//   node bin/tool-ci.mjs check --tool auto-<name> [--as-user <account> --home <dir>] [--no-net] [--report <file>]
//     Layers 1 and 3 without running anything, then the tool's tests and its sample case. With --no-net they run only
//     inside a network namespace; when none can be made here they do not run and the check fails.
//   node bin/tool-ci.mjs review --tool auto-<name> --report <file> --target <id> --out <file> [--config <file>]
//     Layer 4: one turn of the reviewer model (config/factory.json `models`, key in its keyEnv) on every file of the tool
//     and its three closest staged tools (prompts/tool-reviewer.md). Refuses to start unless the check report passed
//     with the network cut on this TOOL.json; passes only when the reviewer passes the tool for that target and finds
//     it no duplicate of a neighbour. The --out report also holds the tool's function card from the same turn (K2).
//   node bin/tool-ci.mjs release --tool auto-<name> --report <file> --review <file> --target <id> --platform <folder>
//          [--publish] [--config <file>] [--token-file <file>] [--askpass <file>] [--validator <file>]
//     Refuses unless that report passed with the network cut, the review passed for that target, and TOOL.json is the
//     one both saw. Without --publish nothing is pushed: it prints the change and the release tag.
//   --tools-dir <dir> (all): where the staged tools are, default tools/ of this repository.
//   Exit: 0 passed (or dry run), 1 failed or refused, 2 usage, 3 commit pushed but its tag did not (the next tag carries it).
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { modelRunner } from "../lib/model.mjs";
import { checkCard, loadVocab, toolReviewCard } from "../lib/graph.mjs";
import { agentTurn } from "../lib/agent.mjs";
import { gitRunner, releaseUnit } from "../lib/publish.mjs";
import { checkTool, releaseTool, reviewTool, runTool, sandboxPrefix, TOOL_NAME_RE } from "../lib/tool.mjs";
import { gitBlobSha } from "../lib/upstream.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PROMPT = "prompts/tool-reviewer.md";

function usage(msg) {
  console.error(`${msg}\nusage: node bin/tool-ci.mjs check|review|release --tool auto-<name> ... (see the head of this file)`);
  process.exit(2);
}

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

async function check(o, dir) {
  const { licences } = readJson(join(ROOT, "config/sources.json"));
  const stat = checkTool(dir, { licences });
  const report = { tool: o.tool, version: stat.manifest?.version ?? null, manifestSha256: stat.manifestSha256, isolated: false,
    network: null, errors: stat.errors, tests: [], sample: null, passed: false, checkedAt: new Date().toISOString() };
  // Code that failed a static layer (an unlisted file, a foreign import, a bad hash) is not run at all.
  if (!stat.errors.length) {
    const box = sandboxPrefix({ asUser: o["as-user"], home: o.home, noNet: o["no-net"] });
    Object.assign(report, { isolated: box.isolated, network: box.note });
    if (!box.prefix) report.errors.push(box.note);
    else Object.assign(report, await runTool(dir, stat.manifest, box.prefix));
  }
  report.passed = !report.errors.length && report.tests.length > 0 && report.tests.every((t) => t.ok) && report.sample?.ok === true;
  if (o.report) writeFileSync(o.report, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`tool ${o.tool} ${report.version ?? "?"}${report.manifestSha256 ? ` (TOOL.json sha256 ${report.manifestSha256.slice(0, 12)})` : ""}`);
  if (report.network) console.log(`network: ${report.network}`);
  for (const e of report.errors) console.log(`error: ${e}`);
  for (const t of report.tests) console.log(`test ${t.run}: ${t.ok ? "ok" : t.error}`);
  if (report.sample) console.log(`sample: ${report.sample.ok ? "ok" : report.sample.error}`);
  console.log(report.passed ? "PASSED" : "FAILED");
  return report.passed ? 0 : 1;
}

/** The config and the tool as they are now, and why the check report does not cover them (empty when it does). */
function checked(o, dir) {
  const config = readJson(o.config ?? join(ROOT, "config/factory.json"));
  if (!Object.hasOwn(config.targets, o.target)) usage(`target: one of ${Object.keys(config.targets).join(", ")}`);
  const report = readJson(o.report);
  const { licences } = readJson(join(ROOT, "config/sources.json"));
  const stat = checkTool(dir, { licences });
  const refuse = [
    report.tool !== o.tool && `the report is for ${String(report.tool).slice(0, 60)}`,
    report.passed !== true && "the check did not pass",
    report.isolated !== true && "the tests did not run with the network cut",
    stat.errors.length && `the tool fails its checks now: ${stat.errors[0]}`,
    stat.manifestSha256 !== report.manifestSha256 && "TOOL.json changed since the check",
  ].filter(Boolean);
  return { config, stat, refuse };
}

const refused = (reasons) => {
  for (const r of reasons) console.error(`refused: ${r}`);
  return 1;
};

async function review(o, dir) {
  if (!o.report || !o.target || !o.out) usage("review needs --report, --target and --out");
  const { config, stat, refuse } = checked(o, dir);
  if (refuse.length) return refused(refuse);
  const template = readFileSync(join(ROOT, PROMPT), "utf8");
  const agent = config.agents.reviewer;
  const runner = modelRunner(config.models, [[agent, "reviewer"]]);
  const work = mkdtempSync(join(tmpdir(), "sf-tool-review-"));
  const turn = async (prompt) => {
    const messageFile = join(work, "review.md");
    writeFileSync(messageFile, prompt);
    const reply = await agentTurn(runner, { agent, sessionKey: `agent:${agent}:tool-${o.tool}-${Date.now()}`, messageFile,
      thinking: config.review?.thinking });
    return reply.text;
  };
  const vocab = loadVocab();
  const r = await reviewTool({ dir, manifest: stat.manifest, toolsDir: dirname(dir), target: o.target, targets: Object.keys(config.targets),
    departments: config.departments, template, vocab }, turn);
  // The function card layer 4 wrote in the same turn (K2), kept only when it passes the graph schema.
  const cardNotes = [...r.dropped];
  let card = null;
  if (r.card) {
    const model = runner.models?.()?.agents?.[agent]?.model ?? `model:${agent}`;
    const t = { where: `tools/${o.tool}/program/TOOL.json`, blob: gitBlobSha(readFileSync(join(dir, "program/TOOL.json"))), manifest: stat.manifest };
    card = toolReviewCard(t, "", r.card, model, vocab);
    const errors = checkCard(card, vocab);
    if (errors.length) {
      cardNotes.push(`card dropped: ${errors.slice(0, 3).join(", ")}`);
      card = null;
    }
  }
  const out = { tool: o.tool, version: stat.manifest.version, manifestSha256: stat.manifestSha256, target: o.target, pass: r.pass,
    ...(r.missing ? { missing: true } : {}), reviewerTarget: r.reviewerTarget, reasons: r.reasons,
    neighbours: r.neighbours.map(({ name, where, score }) => ({ name, where, score })), near: r.near, card, cardNotes,
    prompt: { file: PROMPT, sha256: createHash("sha256").update(template).digest("hex") }, models: runner.models?.() ?? null,
    reviewedAt: new Date().toISOString() };
  writeFileSync(o.out, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`tool ${o.tool} ${out.version} for ${o.target}: neighbours ${out.neighbours.map((x) => `${x.name} ${x.score}`).join(", ") || "none"}`);
  for (const reason of out.reasons) console.log(`reason: ${reason}`);
  console.log(r.pass ? "PASSED" : r.missing ? "FAILED: no verdict" : "FAILED");
  return r.pass ? 0 : 1;
}

async function release(o, dir) {
  if (!o.report || !o.target || !o.platform) usage("release needs --report, --review, --target and --platform");
  const { config, stat, refuse } = checked(o, dir);
  const rv = o.review && existsSync(o.review) ? readJson(o.review) : null;
  refuse.push(...[
    !rv && "no review: run tool-ci.mjs review first (layer 4)",
    rv && rv.tool !== o.tool && `the review is for ${String(rv.tool).slice(0, 60)}`,
    rv && rv.pass !== true && "the reviewer did not pass it",
    rv && rv.target !== o.target && `the review was for target ${String(rv.target).slice(0, 30)}`,
    rv && rv.manifestSha256 !== stat.manifestSha256 && "TOOL.json changed since the review",
  ].filter(Boolean));
  if (refuse.length) return refused(refuse);
  // The companion skill sits beside its program: in the platform's own skills/ when the repo is split that way.
  const at = config.places?.[o.target]?.find((p) => p.path === `${o.platform}/skills`);
  const unit = releaseUnit(at ? { ...config, places: { [o.target]: [{ path: at.path }] } } : config, o.target);
  const tokenFile = o["token-file"] ?? (o.publish ? config.git.tokenFile : config.git.readTokenFile ?? config.git.tokenFile);
  const git = gitRunner({ tokenFile, askpass: o.askpass ?? config.git.askpass });
  const result = await releaseTool(git, { owner: config.owner, repo: unit.repo, branch: config.git.branch, platform: o.platform,
    path: unit.path, group: unit.group, agent: unit.agent, tagPrefix: unit.tagPrefix, dir, manifest: stat.manifest,
    validator: o.validator ?? config.validator, node: process.execPath, user: config.git.user, email: config.git.email, dryRun: !o.publish });
  console.log(JSON.stringify(result, null, 2));
  if (!o.publish) console.log("dry run: nothing pushed (add --publish to release)");
  return result.tagError ? 3 : 0;
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, options: {
      tool: { type: "string" }, "tools-dir": { type: "string" }, report: { type: "string" },
      "as-user": { type: "string" }, home: { type: "string" }, "no-net": { type: "boolean" },
      target: { type: "string" }, platform: { type: "string" }, publish: { type: "boolean" }, config: { type: "string" },
      "token-file": { type: "string" }, askpass: { type: "string" }, validator: { type: "string" },
      review: { type: "string" }, out: { type: "string" },
    } });
  } catch (err) {
    usage(err.message);
  }
  const { values: o, positionals: [cmd, ...rest] } = parsed;
  if (rest.length || !["check", "review", "release"].includes(cmd)) usage("first argument: check, review or release");
  if (!TOOL_NAME_RE.test(o.tool ?? "")) usage("--tool auto-<lowercase name>");
  if (o["as-user"] && !o.home) usage("--as-user needs --home (a folder that account owns)");
  const dir = join(o["tools-dir"] ?? join(ROOT, "tools"), o.tool);
  if (!existsSync(dir)) usage(`no staged tool at ${dir}`);
  return { check, review, release }[cmd](o, dir);
}

main().then((code) => {
  process.exitCode = code;
}, (err) => {
  console.error(`error: ${String(err?.message ?? err).slice(0, 600)}`);
  process.exitCode = 1;
});
