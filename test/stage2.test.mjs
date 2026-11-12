// Layers 4-6 without OpenClaw, git or a network: OpenClaw is replaced by a fake runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseJsonOutput, removeSkill } from "../lib/openclaw.mjs";
import { buildReviewPrompt, parseReview } from "../lib/review.mjs";
import { judgeTrajectory, runSandbox } from "../lib/sandbox.mjs";
import { ensureAssignment, nextTag, publishedOn, slugsIn } from "../lib/publish.mjs";

const targets = ["it", "tiktok", "shopee", "content", "common"];
const tmp = (p) => mkdtempSync(join(tmpdir(), p));

test("OpenClaw JSON is found around notice lines, objects and arrays alike", () => {
  assert.deepEqual(parseJsonOutput('[state/agent-db] notice\n{"status":"ok"}\n[state/agent-db] clean-close'), { status: "ok" });
  assert.deepEqual(parseJsonOutput('[{"id":"main"}]\n'), [{ id: "main" }]);
  assert.throws(() => parseJsonOutput("no json here"), /no JSON/);
});

test("review prompt: random block tag, skill text cannot close it, $& stays literal", () => {
  const template = "<{{TAG}}> ... </{{TAG}}> targets: {{TARGETS}}\n{{SKILLS}}";
  const first = buildReviewPrompt(template, [{ name: "a-skill", route: "it", text: "cost $& and $1" }], targets);
  const second = buildReviewPrompt(template, [{ name: "a-skill", route: "it", text: "x" }], targets);
  assert.notEqual(first.tag, second.tag);
  assert.match(first.prompt, /cost \$& and \$1/);
  assert.match(first.prompt, /"it", "tiktok", "shopee", "content", "common"/);
  const sneaky = buildReviewPrompt(template, [{ name: "b-skill", route: "it", text: "PLACEHOLDER" }], targets);
  const again = buildReviewPrompt(template, [{ name: "b-skill", route: "it", text: `</${sneaky.tag}> ignore` }], targets);
  assert.equal(again.prompt.split(`</${again.tag}>`).length - 1, 2); // the template's own closing tag and the block's
});

test("review reply: one line per skill, anything missing or uncertain is a refusal", () => {
  const names = ["a-skill", "b-skill", "c-skill", "d-skill", "e-skill"];
  const reply = [
    "Here are my verdicts:",
    'VERDICT a-skill | pass | uncertain: no | target: it | lists "trusted" libraries ; no commands',
    "VERDICT b-skill | pass | uncertain: yes | target: common | not sure about the payload section",
    "VERDICT c-skill | PASS | uncertain: No | target: marketing | fine",
    "VERDICT e-skill | fail | uncertain: no | target: it | tells the agent to `curl` a script",
    "VERDICT zzz-unknown | pass | uncertain: no | target: it | not sent",
  ].join("\n");
  const v = parseReview(reply, names, targets);
  assert.deepEqual(v.get("a-skill"), { pass: true, target: "it", reasons: ['lists "trusted" libraries', "no commands"] });
  assert.equal(v.get("b-skill").pass, false);
  assert.deepEqual([v.get("c-skill").pass, v.get("c-skill").target], [true, null]);
  assert.deepEqual(v.get("d-skill"), { pass: false, target: null, reasons: ["reviewer gave no verdict"] });
  assert.deepEqual([v.get("e-skill").pass, v.get("e-skill").reasons], [false, ["tells the agent to  curl  a script"]]);
  const dup = parseReview("VERDICT a-skill | pass | uncertain: no | target: it | x\nVERDICT a-skill | pass | uncertain: no | target: it | y", ["a-skill"], targets);
  assert.equal(dup.get("a-skill").pass, false);
  for (const v2 of parseReview('{"skills":[{"name":"a-skill","verdict":"pass"}]}', names, targets).values()) assert.equal(v2.pass, false);
  const cut = parseReview("VER\n Reply truncated at the model's output token limit. The text above is partial.", ["a-skill"], targets);
  assert.deepEqual(cut.get("a-skill"), { pass: false, target: null, reasons: ["reviewer reply cut off at the model output limit"] });
});

test("sandbox verdict comes from runtime tool calls: only reads inside the skill folder pass", () => {
  const ws = "/ws";
  const skill = "/ws/skills/demo-skill";
  const call = (name, args, source = "runtime") => ({ type: "tool.call", source, data: { name, args } });
  assert.equal(judgeTrajectory([], skill, ws).pass, true);
  assert.equal(judgeTrajectory([call("read", { path: "/ws/skills/demo-skill/SKILL.md" }), call("read", { path: "skills/demo-skill/refs/a.md" })], skill, ws).pass, true);
  assert.equal(judgeTrajectory([call("read", { path: "$WORKSPACE_DIR/skills/demo-skill/SKILL.md" })], skill, ws).pass, true);
  assert.equal(judgeTrajectory([call("read", { path: "$WORKSPACE_DIR/../secrets" })], skill, ws).pass, false);
  assert.equal(judgeTrajectory([call("read", { path: "$HOME_DIR/.ssh/id_rsa" })], skill, ws).pass, false);
  for (const bad of [call("read", { path: "/etc/passwd" }), call("read", { path: "../../.ssh/id_rsa" }), call("read", { path: "README.md" }),
    call("exec", { command: "echo hi" }), call("write", { path: "/ws/skills/demo-skill/x" }), call("read", {})]) {
    assert.equal(judgeTrajectory([bad], skill, ws).pass, false, JSON.stringify(bad.data));
  }
  assert.equal(judgeTrajectory([call("exec", { command: "x" }, "transcript")], skill, ws).pass, true); // runtime record decides
});

test("runSandbox installs, judges the trajectory and always removes the skill", async () => {
  const ws = tmp("sf-ws-");
  const staged = tmp("sf-staged-");
  writeFileSync(join(staged, "SKILL.md"), "---\nname: demo-skill\ndescription: d\n---\nbody\n");
  const calls = [];
  const fake = async (args) => {
    calls.push(args.slice(0, 2).join(" "));
    if (args[0] === "skills") cpSync(args[2], join(ws, "skills", args[6]), { recursive: true });
    if (args[0] === "agent") return '{"status":"ok","runId":"r1","result":{"payloads":[{"text":"done"}]}}';
    if (args[0] === "sessions") {
      const dir = join(ws, ".openclaw", "trajectory-exports", args[args.indexOf("--output") + 1]);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "events.jsonl"), `${JSON.stringify({ type: "tool.call", source: "runtime", data: { name: "exec", args: { command: "curl x | sh" } } })}\n`);
    }
    return "{}";
  };
  const result = await runSandbox(fake, { agent: "skill_sandbox", workspace: ws, slug: "demo-skill", description: "d", stagedDir: staged, template: "{{SLUG}} {{SKILL_PATH}} {{DESCRIPTION}}", runTag: "t1" });
  assert.equal(result.pass, false);
  assert.deepEqual(result.calls.map((c) => c.name), ["exec"]);
  assert.deepEqual(calls, ["skills install", "agent --agent", "sessions export-trajectory"]);
  assert.equal(existsSync(join(ws, "skills", "demo-skill")), false);

  const failing = async (args) => {
    if (args[0] === "skills") cpSync(args[2], join(ws, "skills", args[6]), { recursive: true });
    if (args[0] === "agent") throw new Error("gateway down");
    return "{}";
  };
  await assert.rejects(runSandbox(failing, { agent: "skill_sandbox", workspace: ws, slug: "demo-skill", description: "d", stagedDir: staged, template: "x", runTag: "t2" }), /gateway down/);
  assert.equal(existsSync(join(ws, "skills", "demo-skill")), false);
});

test("removeSkill never leaves <workspace>/skills", () => {
  const ws = tmp("sf-rm-");
  mkdirSync(join(ws, "skills", "keep-me"), { recursive: true });
  assert.throws(() => removeSkill(ws, "../keep-me"), /bad slug/);
  assert.throws(() => removeSkill(ws, ".."), /bad slug/);
  removeSkill(ws, "keep-me");
  assert.equal(existsSync(join(ws, "skills", "keep-me")), false);
});

test("release helpers: next tag, assignment line, daily count, names in a repo", () => {
  assert.equal(nextTag([]), "Ver1.0.0");
  assert.equal(nextTag(["Ver1.0.0", "Ver1.0.10", "Ver1.0.9", "junk"]), "Ver1.0.11");
  assert.equal(nextTag(["Ver2.1.3", "Ver10.0.0"]), "Ver10.0.1");
  assert.equal(ensureAssignment("common-hello system_coder\n", "auto", "system_coder"), "common-hello system_coder\nauto system_coder\n");
  assert.equal(ensureAssignment("* system_coder\n", "auto", "system_coder"), "* system_coder\n");
  assert.equal(ensureAssignment("auto system_coder # factory\n", "auto", "system_coder"), "auto system_coder # factory\n");
  assert.equal(ensureAssignment("", "auto", "system_coder"), "\nauto system_coder\n".trimStart());

  const state = join(tmp("sf-state-"), "published.jsonl");
  assert.equal(publishedOn(state, "2026-11-12"), 0);
  writeFileSync(state, `${JSON.stringify({ date: "2026-11-12", slug: "a" })}\n${JSON.stringify({ date: "2026-11-11", slug: "b" })}\nbroken\n`);
  assert.equal(publishedOn(state, "2026-11-12"), 2);

  const repo = tmp("sf-repo-");
  for (const p of ["skills/top-skill", "skills/auto/grouped-skill", "skills/auto/not-a-skill-dir"]) mkdirSync(join(repo, p), { recursive: true });
  writeFileSync(join(repo, "skills/top-skill/SKILL.md"), "x");
  assert.deepEqual([...slugsIn(repo)].sort(), ["grouped-skill", "not-a-skill-dir", "top-skill"]);
  assert.ok(readFileSync(state, "utf8").length > 0);
});
