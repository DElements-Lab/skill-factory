#!/usr/bin/env node
// sf_tool_ci (SKILL-FACTORY.md §3.5, T1): checks a tool staged in tools/auto-<name>/ (lib/tool.mjs) and releases it.
// Usage:
//   node bin/tool-ci.mjs check --tool auto-<name> [--as-user <account> --home <dir>] [--no-net] [--report <file>]
//     Layers 1 and 3 without running anything, then the tool's tests and its sample case. With --no-net they run only
//     inside a network namespace; when none can be made here they do not run and the check fails.
//   node bin/tool-ci.mjs release --tool auto-<name> --report <file> --target <id> --platform <folder>
//          [--publish] [--config <file>] [--token-file <file>] [--askpass <file>] [--validator <file>]
//     Refuses unless that report passed with the network cut and TOOL.json is the one it checked. Without --publish
//     nothing is pushed: it prints the change and the release tag.
//   --tools-dir <dir> (both): where the staged tools are, default tools/ of this repository.
//   Exit: 0 passed (or dry run), 1 failed or refused, 2 usage, 3 commit pushed but its tag did not (the next tag carries it).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gitRunner, releaseUnit } from "../lib/publish.mjs";
import { checkTool, releaseTool, runTool, sandboxPrefix, TOOL_NAME_RE } from "../lib/tool.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function usage(msg) {
  console.error(`${msg}\nusage: node bin/tool-ci.mjs check|release --tool auto-<name> ... (see the head of this file)`);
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

async function release(o, dir) {
  if (!o.report || !o.target || !o.platform) usage("release needs --report, --target and --platform");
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
  if (refuse.length) {
    for (const r of refuse) console.error(`refused: ${r}`);
    return 1;
  }
  const unit = releaseUnit(config, o.target);
  const tokenFile = o["token-file"] ?? (o.publish ? config.git.tokenFile : config.git.readTokenFile ?? config.git.tokenFile);
  const git = gitRunner({ tokenFile, askpass: o.askpass ?? config.git.askpass });
  const result = await releaseTool(git, { owner: config.owner, repo: unit.repo, branch: config.git.branch, platform: o.platform,
    group: unit.group, agent: unit.agent, tagPrefix: unit.tagPrefix, dir, manifest: stat.manifest,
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
    } });
  } catch (err) {
    usage(err.message);
  }
  const { values: o, positionals: [cmd, ...rest] } = parsed;
  if (rest.length || !["check", "release"].includes(cmd)) usage("first argument: check or release");
  if (!TOOL_NAME_RE.test(o.tool ?? "")) usage("--tool auto-<lowercase name>");
  if (o["as-user"] && !o.home) usage("--as-user needs --home (a folder that account owns)");
  const dir = join(o["tools-dir"] ?? join(ROOT, "tools"), o.tool);
  if (!existsSync(dir)) usage(`no staged tool at ${dir}`);
  return cmd === "check" ? check(o, dir) : release(o, dir);
}

main().then((code) => {
  process.exitCode = code;
}, (err) => {
  console.error(`error: ${String(err?.message ?? err).slice(0, 600)}`);
  process.exitCode = 1;
});
