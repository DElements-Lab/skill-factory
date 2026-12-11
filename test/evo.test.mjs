// sf_evo (lib/evo.mjs, bin/evo.mjs): the gap, skill and silence rules, and the issues against a fake GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../bin/evo.mjs";
import { buildEvoReport, evoWindow, gapIssue, gapMarker, issuesClient, renderEvoReport, REPORT_MARKER, syncIssues } from "../lib/evo.mjs";
import { parseRequest } from "../lib/issues.mjs";
import { loadSignalsConfig, SUMMARY_KEYS } from "../lib/signals.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// The rules, on four Macs; config/signals.json lists fewer (ha41).
const CONFIG = { ...loadSignalsConfig(readFileSync(join(ROOT, "config/signals.json"), "utf8")), machines: ["it", "shopee", "tiktok", "content"] };
const NOW = Date.parse("2026-12-18T03:00:00Z"); // Friday of 2026-W51, 10:00 in Vietnam
const rec = (d, machine, o = {}) => ({ day: `2026-12-${d}`, machine, skills: {}, commands: {}, modules: {}, ...o,
  summary: { ...Object.fromEntries(SUMMARY_KEYS.map((k) => [k, 0])), ...o.summary } });
const row = (slug, o = {}) => ({ slug, name: slug, path: `skills/x/${slug}/SKILL.md`, department: "shopee", status: "released", description: "", ...o });
const build = (records, rows = [row("other")]) => buildEvoReport({ records, rows, config: CONFIG, now: NOW });

test("window: 14 finished days, ending yesterday in Vietnam", () => {
  assert.deepEqual(evoWindow(CONFIG, NOW), { from: "2026-12-04", to: "2026-12-17" });
  assert.equal(evoWindow(CONFIG, Date.parse("2026-12-18T18:00:00Z")).to, "2026-12-18", "01:00 on the 19th in Vietnam");
});

test("gaps: two Macs or three days; less is not a gap; what the catalog carries by name is not one either", () => {
  const r = build([
    rec(15, "shopee", { commands: { ffmpeg: 2, jq: 1, pandoc: 1 }, modules: { faster_whisper: 1 } }),
    rec(16, "shopee", { commands: { jq: 1, pandoc: 1 } }),
    rec(17, "shopee", { commands: { jq: 1 } }),
    rec(17, "tiktok", { commands: { ffmpeg: 1, gh: 1, yq: 0 }, modules: { faster_whisper: 1 } }),
    rec(17, "it", { commands: { gh: 1, yq: 1 } }),
  ], [row("auto-gh"), row("video-cut", { description: "Cuts video with ffmpeg." }), row("old", { status: "retired", name: "jq" })]);
  assert.deepEqual(r.gaps.map((g) => [g.kind, g.name, g.machines.join(), g.days, g.sessions]), [
    ["command", "ffmpeg", "shopee,tiktok", 2, 3], ["module", "faster_whisper", "shopee,tiktok", 2, 2], ["command", "jq", "shopee", 3, 3]]);
  assert.deepEqual(r.gaps[0].related, ["video-cut"], "a skill that mentions the name is listed, it does not fill the gap");
});

test("skills: used outside the catalog by name; never used as counts per department of a Mac", () => {
  const r = build([rec(17, "shopee", { skills: { "listing-writer": 2, "my-own": 1, constructor: 1 } })],
    [row("listing-writer"), row("voucher-plan"), row("invoice", { department: "fad" }), row("legacy-one", { status: "legacy" })]);
  assert.deepEqual(r.skills.notInCatalog.map((s) => s.name), ["constructor", "my-own"]);
  assert.deepEqual(r.skills.neverUsed, { shopee: { released: 2, neverUsed: 1 } });
  assert.ok(!JSON.stringify(r.skills).includes("voucher-plan"), "unused skills are counted, not named");
});

test("silent Macs: two finished days without a file; unread share of the events", () => {
  const r = build([rec(17, "it", { summary: { events: 100, events_unread: 25 } }), rec(16, "shopee", { summary: { events: 100 } }), rec(15, "tiktok")]);
  assert.deepEqual(r.machines.map((m) => [m.machine, m.quietDays, m.silent]), [["it", 0, false], ["shopee", 1, false], ["tiktok", 2, true], ["content", 14, true]]);
  assert.deepEqual([r.machines[0].unreadShare, r.machines[2].unreadShare, r.unreadShare], [0.25, null, 0.125]);
  assert.match(renderEvoReport(r), /\| tiktok \(mất tín hiệu\) \| 1 \| 2026-12-15 \|/);
});

test("a gap issue is a tool request the intake can read, with no factory label", () => {
  const r = build([rec(17, "it", { commands: { ffmpeg: 1 } }), rec(17, "shopee", { commands: { ffmpeg: 1 } })]);
  const issue = gapIssue(r.gaps[0], r);
  assert.equal(issue.body.split("\n")[0], gapMarker(r.gaps[0]));
  const { request } = parseRequest(issue.body, { maxBodyChars: 8000 });
  assert.deepEqual([request.kind, request.platform, request.urgency.split("\n")[0]], ["tool", "it, shopee", "Thường"]);
  assert.match(issue.title, /^\[tool mới\] /);
});

/** GitHub issues in memory, through fetch. */
function fakeGitHub({ keepLabels = true, failPatch = [] } = {}) {
  const issues = [];
  const labels = new Set();
  const calls = [];
  const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const fetch = async (url, init) => {
    const u = new URL(url);
    const p = u.pathname.replace("/repos/o/skill-factory", "").replace("/repos/DElements-Lab/skill-factory", "");
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, path: p, body, auth: init.headers.Authorization });
    if (p.startsWith("/labels/")) return labels.has(p.slice(8)) ? res(200, { name: p.slice(8) }) : res(404, {});
    if (p === "/labels") return labels.has(body.name) ? res(422, { message: "Validation Failed" }) : (labels.add(body.name), res(201, body));
    if (init.method === "PATCH" && failPatch.length) return failPatch.shift(), res(502, {});
    if (p === "/issues" && init.method === "GET") {
      assert.equal(u.searchParams.get("state"), "all");
      const hit = issues.filter((i) => i.labels.some((l) => l.name === u.searchParams.get("labels")));
      const page = Number(u.searchParams.get("page"));
      return res(200, hit.slice((page - 1) * 100, page * 100));
    }
    if (p === "/issues") {
      const i = { number: issues.length + 1, state: "open", created_at: "2026-12-18T03:00:00Z", title: body.title, body: body.body, labels: keepLabels ? body.labels.map((name) => ({ name })) : [] };
      issues.push(i);
      return res(201, i);
    }
    const i = issues.find((x) => p === `/issues/${x.number}`);
    return i ? (Object.assign(i, body), res(200, i)) : res(404, {});
  };
  return { issues, labels, calls, fetch, writes: () => calls.filter((c) => c.method !== "GET"), gh: issuesClient({ owner: "o", repo: "skill-factory", token: "T", fetch }) };
}
const many = (...names) => build([rec(17, "it", { commands: Object.fromEntries(names.map((n) => [n, 1])) }), rec(17, "shopee", { commands: Object.fromEntries(names.map((n) => [n, 1])) })]);

test("issues: at most three new gaps a week, one standing report, a second run files nothing twice", async () => {
  const g = fakeGitHub();
  const r = many("ffmpeg", "jq", "pandoc", "rg", "yq");
  const first = await syncIssues(g.gh, r, CONFIG);
  assert.deepEqual([first.created.map((c) => c.name), first.waiting, first.action], [["ffmpeg", "jq", "pandoc"], 2, "created"]);
  assert.deepEqual([...g.labels].sort(), ["evo-gap", "evo-report"]);
  assert.equal(g.issues.length, 4);
  assert.ok(g.issues[3].body.startsWith(REPORT_MARKER));
  assert.match(g.issues[3].body, /\| `ffmpeg` \| lệnh \| it, shopee \| 1 \| 2 \| - \| #1 \|/);
  assert.match(g.issues[3].body, /2 mục chưa mở issue/);

  const before = g.writes().length;
  const second = await syncIssues(g.gh, r, CONFIG);
  assert.deepEqual([second.created, second.known, second.action, g.issues.length], [[], 3, "unchanged", 4]);
  assert.equal(g.writes().length, before);

  // Next week: room again, the report is rewritten in place, a gap someone closed stays closed and is not filed again.
  g.issues[0].state = "closed";
  const next = await syncIssues(g.gh, { ...r, week: "2026-W52" }, CONFIG);
  assert.deepEqual([next.created.map((c) => c.name), next.action, next.report], [["rg", "yq"], "updated", 4]);
  assert.deepEqual([g.issues[0].state, g.issues[3].title, g.issues.length], ["closed", "Evo: báo cáo tuần 2026-W52", 6]);
});

test("issues: two runs at the same time end with one open issue per name and one report", async () => {
  const g = fakeGitHub();
  const r = many("ffmpeg", "jq");
  await Promise.all([syncIssues(g.gh, r, CONFIG), syncIssues(g.gh, r, CONFIG)]);
  const open = g.issues.filter((i) => i.state === "open").map((i) => i.body.split("\n", 1)[0]);
  assert.equal(new Set(open).size, open.length);
  assert.equal(open.length, 3);
  assert.deepEqual((await syncIssues(g.gh, r, CONFIG)).created, []);
});

test("issues: a duplicate whose close failed is closed by the next run, and counts once in the week", async () => {
  const g = fakeGitHub({ failPatch: [1, 1] });
  const two = many("ffmpeg", "jq");
  // No label yet: both runs see 404 and the second POST gets 422, which is no error.
  await Promise.allSettled([syncIssues(g.gh, two, CONFIG), syncIssues(g.gh, two, CONFIG)]);
  const openGaps = () => g.issues.filter((i) => i.state === "open" && i.body.startsWith("<!-- sf_evo:gap:")).map((i) => i.body.split("\n", 1)[0]);
  assert.ok(openGaps().length > new Set(openGaps()).size, "the setup leaves a duplicate open");
  const next = await syncIssues(g.gh, many("ffmpeg", "jq", "pandoc"), CONFIG);
  assert.deepEqual([next.created.map((c) => c.name), next.waiting], [["pandoc"], 0]);
  assert.deepEqual([openGaps().length, new Set(openGaps()).size], [3, 3]);
});

test("issues: a person's issue with the label but no marker is left alone; a lost label or an HTTP error stops the run without the token", async () => {
  const g = fakeGitHub();
  g.issues.push({ number: 1, state: "open", created_at: "2026-12-18T00:00:00Z", title: "mine", body: "text", labels: [{ name: "evo-report" }] });
  await syncIssues(g.gh, many("jq"), CONFIG);
  assert.equal(g.issues[0].body, "text");
  await assert.rejects(syncIssues(fakeGitHub({ keepLabels: false }).gh, many("jq"), CONFIG), /without the label evo-gap/);
  const denied = issuesClient({ owner: "o", repo: "r", token: "SECRET", fetch: async () => ({ ok: false, status: 403, json: async () => ({ message: "Resource not accessible by integration" }) }) });
  await assert.rejects(denied("POST", "/issues", {}), (e) => /HTTP 403 Resource not accessible/.test(e.message) && !e.message.includes("SECRET"));
});

test("the command: report without a network, then issues with the token file; no catalog is an error", async () => {
  const w = mkdtempSync(join(tmpdir(), "sf-evo-"));
  for (const m of ["it", "content"]) {
    mkdirSync(join(w, "signals/2026-12-17"), { recursive: true });
    writeFileSync(join(w, "signals/2026-12-17", `${m}.json`), JSON.stringify({ v: 1, ...rec(17, m, { commands: { ffmpeg: 1 } }) }));
  }
  mkdirSync(join(w, "catalog"));
  const out = [];
  const g = fakeGitHub();
  const go = (...argv) => run({ argv, now: NOW, fetch: g.fetch, log: (l) => out.push(l), error: (l) => out.push(l) });
  assert.equal(await go("report", "--signals", w, "--catalog", join(w, "catalog"), "--out", join(w, "out")), 1);
  assert.match(out.at(-1), /no catalog rows/);
  writeFileSync(join(w, "catalog/catalog.jsonl"), `${JSON.stringify(row("other"))}\n`);
  assert.equal(await go("report", "--signals", w, "--catalog", join(w, "catalog"), "--out", join(w, "out")), 0);
  assert.equal(g.calls.length, 0);
  writeFileSync(join(w, "token"), "ghs_fake\n");
  assert.equal(await go("issues", "--report", join(w, "out/evo-report.json"), "--token", join(w, "token")), 0);
  assert.match(out.at(-1), /^issues: report #2 created; 1 new gap\(s\) #1 ffmpeg, 0 filed before, 0 waiting for next week$/);
  assert.ok(g.calls.every((c) => c.auth === "Bearer ghs_fake"));
  assert.equal(await go("issues"), 2);
});

test("sf_evo.yaml and trigger: dry by default, the cron in mode write away from 17:00 and 18:00 UTC, issue token narrow", () => {
  const read = (p) => readFileSync(join(ROOT, p), "utf8");
  assert.match(read(".harness/sf_evo.yaml"), /<\+input>\.default\(dry\)\.allowedValues\(dry,write\)/);
  const trigger = read("infra/triggers/trg_sf_evo.yaml");
  assert.match(trigger, /^\s+expression: 0 3 \* \* \*$/m);
  assert.match(trigger, /name: mode\n\s+type: String\n\s+value: write/);
  const sh = read("bin/cloud-evo.sh");
  assert.match(sh, /--permissions contents:read/);
  assert.match(sh, /--permissions issues:write /);
  assert.doesNotMatch(sh, /contents:write/);
  assert.ok(sh.indexOf("evo.mjs report") < sh.indexOf("issues:write \\"), "the report is in the log before the issue token");
});
