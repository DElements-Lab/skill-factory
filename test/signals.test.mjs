// sf_signals (lib/signals.mjs, bin/signals.mjs): what the receiver refuses without repeating it, and the branch store
// against a local bare repository (first use, unchanged, run cap, another run in between, 90 days).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { run, store } from "../bin/signals.mjs";
import { decodePayload, loadSignalsConfig, readDays, SUMMARY_KEYS } from "../lib/signals.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// The rules, on four Macs; config/signals.json lists fewer (ha41).
const CONFIG = { ...loadSignalsConfig(readFileSync(join(ROOT, "config/signals.json"), "utf8")), machines: ["it", "shopee", "tiktok", "content"] };
const NOW = Date.parse("2026-12-12T01:30:00Z"); // 08:30 in Vietnam
const SUMMARY = Object.fromEntries(SUMMARY_KEYS.map((k, i) => [k, i + 1]));
const day = (o = {}) => ({ day: "2026-12-11", machine: "shopee", summary: SUMMARY, skills: { "gws-drive": 3 }, commands: { ffmpeg: 2 }, modules: { openpyxl: 1 }, ...o });
const payload = (...days) => ({ v: 1, sent: "2026-12-12", days });
const b64 = (x) => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url");
const decode = (x) => decodePayload(b64(x), CONFIG, NOW);

test("a good payload comes back as checked values; padding is accepted", () => {
  const r = decode(payload(day(), day({ machine: "it", skills: {}, commands: {}, modules: {} })));
  assert.deepEqual(r.days[0], day());
  assert.equal(r.days.length, 2);
  for (const pad of ["", " ", "  "]) { // JSON of three lengths, so base64 ends in 0, 1 and 2 "="
    const text = JSON.stringify(payload(day({ skills: { [`ab${"b".repeat(pad.length)}`]: 1 } })));
    const padded = Buffer.from(text).toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
    assert.equal(decodePayload(padded, CONFIG, NOW).days.length, 1);
  }
  // Names that live on Object.prototype are plain names here.
  assert.deepEqual(Object.keys(decode(payload(day({ skills: { constructor: 1 } }))).days[0].skills), ["constructor"]);
});

test("trap payloads: the whole payload is refused, the message names the place and never the value", () => {
  const raw = JSON.stringify(payload(day()));
  const traps = [
    ["phone as a skill", payload(day({ skills: { "0912345678": 1 } })), /days\[0\]\.skills\[0\]: a run of 5/, "0912345678"],
    ["phone with dots", payload(day({ skills: { "0912.345.678": 1 } })), /not a plain name/, "0912"],
    ["phone with dashes", payload(day({ skills: { "0912-345-678": 1 } })), /skills\[0\]: 9 or more digits/, "0912"],
    ["a person with dots", payload(day({ skills: { "nguyen.van.lan": 1 } })), /not a plain name/, "lan"],
    ["capitals", payload(day({ skills: { NguyenVanLan: 1 } })), /not a plain name/, "Lan"],
    ["phone in a longer name", payload(day({ skills: { "khach-84912345": 1 } })), /a run of 5/, "84912345"],
    ["a Vietnamese sentence", payload(day({ skills: { "Chị Lan ơi, đơn hàng của em đâu": 1 } })), /not a plain name/, "Lan"],
    ["a name without marks, as a command", payload(day({ commands: { NguyenThiLan: 1 } })), /commands\[0\]: not on the public list/, "Nguyen"],
    ["a name as a module", payload(day({ modules: { tranvanb: 1 } })), /modules\[0\]: not on the public list/, "tranvanb"],
    ["text as a count", payload(day({ skills: { ab: "gọi lại 0912345678" } })), /skills\[0\]: not a whole number/, "0912"],
    ["a nested object", payload(day({ skills: { ab: { note: "Lan" } } })), /skills\[0\]: not a whole number/, "Lan"],
    ["a list for a map", payload(day({ skills: ["Lan"] })), /skills: not an object/, "Lan"],
    ["an unknown key", payload({ ...day(), note: "Lan" }), /days\[0\]: unknown key/, "Lan"],
    ["an unknown summary key", payload(day({ summary: { ...SUMMARY, Lan: 1 } })), /summary: unknown key/, "Lan"],
    ["an unknown top key", { ...payload(day()), Lan: 1 }, /payload: unknown key/, "Lan"],
    ["__proto__ at the top", raw.replace('{"v":1', '{"__proto__":{"Lan":1},"v":1'), /payload: unknown key/, "Lan"],
    ["__proto__ in a day", raw.replace('{"day"', '{"__proto__":{"Lan":1},"day"'), /days\[0\]: unknown key/, "Lan"],
    ["__proto__ as a skill", raw.replace('"gws-drive":3', '"__proto__":3'), /not a plain name/, "__proto__"],
    ["a key given twice", raw.replace('"gws-drive":3', '"ab":"Lan","ab":3'), /a key given twice/, "Lan"],
    ["a key given twice behind exponents", raw.replace('"sessions":1', '"sessions":1,"sessions":0').replace('"events":2', '"events":1e7').replace('"tool_calls":4', '"tool_calls":1e7'), /not compact JSON/, "1e7"],
    ["a key given twice behind exponents after a space", `${raw.replace('"gws-drive":3', '"ab":"Lan","ab":3').replace('"events":2', '"events": 1e7').replace('"tool_calls":4', '"tool_calls": 1e7').replace('"tool_errors":1', '"tool_errors": 1e7')} `, /not compact JSON/, "Lan"],
    ["spaces", JSON.stringify(payload(day()), null, 1), /not compact JSON/, "gws"],
    ["not JSON", "Chị Lan 0912345678", /not JSON in UTF-8/, "Lan"],
    ["no summary", (() => { const { summary, ...d } = day(); return payload(d); })(), /days\[0\]: no summary/, "gws"],
    ["negative", payload(day({ skills: { ab: -77 } })), /not a whole number/, "77"],
    ["too large", payload(day({ skills: { ab: 10_000_001 } })), /not a whole number/, "10000001"],
    ["a fraction", payload(day({ skills: { ab: 1.5 } })), /not compact JSON/, "1.5"],
    ["a long name", payload(day({ skills: { ["x".repeat(65)]: 1 } })), /not a plain name/, "xxx"],
    ["an unknown machine", payload(day({ machine: "lan-laptop" })), /machine: not a known machine/, "lan"],
    ["a future day", payload(day({ day: "2026-12-13" })), /days\[0\]\.day: in the future/, "12-13"],
    ["an old day", payload(day({ day: "2026-11-21" })), /older than 20 days/, "11-21"],
    ["no such day", payload(day({ day: "2026-02-30" })), /no such date/, "02-30"],
    ["a path for a day", payload(day({ day: "../../main" })), /not a YYYY-MM-DD/, "main"],
    ["a day twice", payload(day(), day()), /days\[1\]: the same machine and day twice/, "shopee"],
    ["sent in the future", { ...payload(day()), sent: "2026-12-13" }, /sent: in the future/, "12-13"],
    ["sent three days ago", { ...payload(day()), sent: "2026-12-09" }, /sent: older than 2 days/, "12-09"],
    ["version 2", { ...payload(day()), v: 2 }, /v: not 1/, "2 "],
    ["no days", payload(), /days: not a list with entries/, "[]"],
    ["null", "null", /payload: not an object/, "null"],
  ];
  for (const [what, p, rule, secret] of traps) {
    assert.throws(() => decode(p), (e) => {
      assert.match(e.message, rule, what);
      assert.ok(!e.message.includes(secret), `${what}: the message repeats the value`);
      return true;
    }, what);
  }
  assert.equal(decode(payload(day({ day: "2026-11-22" }))).days.length, 1, "20 days old is still in");
  for (const bad of ["", "a b", "YQ+/", "$(id)", "<+secrets.getValue(\"k\")>", undefined]) {
    assert.throws(() => decodePayload(bad, CONFIG, NOW), /^Error: payload: (empty|not base64url)$/);
  }
  assert.throws(() => decodePayload("A".repeat(80_004), CONFIG, NOW), /over 60000 bytes/);
  assert.throws(() => decode(payload(day({ skills: Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`skill-number-${i}-abc`, 1])) }))), /over 60000 bytes/);
});

test("the command: $SF_PAYLOAD only, usage 2, a refusal is exit 1 and says nothing of the value", () => {
  const out = [];
  const go = (argv, p) => run({ argv, env: { SF_PAYLOAD: p }, now: NOW, log: (l) => out.push(l), error: (l) => out.push(l) });
  assert.equal(go(["check"], b64(payload(day()))), 1, "shopee is not in config/signals.json (ha41)");
  assert.equal(go(["check"], b64(payload(day({ machine: "content" })))), 0);
  assert.match(out.at(-1), /^ok 2026-12-11 content: 1 sessions, 1 skills, 1 commands, 1 modules$/);
  assert.equal(go(["check"], b64(payload(day({ machine: "content", skills: { "0912345678": 1 } })))), 1);
  assert.doesNotMatch(out.at(-1), /0912/);
  for (const argv of [[], ["store"], ["check", "x"], ["--payload", "x"]]) assert.equal(go(argv, "x"), 2);
});

// These runs use the real clock, as the commits do: the fixed days must not grow too old for the branch.
const STORE = { ...CONFIG, keepDays: 36_500 };

function bare() {
  const base = mkdtempSync(join(tmpdir(), "sf-signals-"));
  const dir = join(base, "remote.git");
  assert.equal(spawnSync("git", ["init", "-q", "--bare", dir]).status, 0);
  const git = (...a) => spawnSync("git", ["--git-dir", dir, ...a], { encoding: "utf8" });
  let n = 0;
  return { remote: pathToFileURL(dir).href, work: () => join(base, `w${n++}`), show: (p) => git("show", `data/signals:${p}`).stdout,
    files: () => git("ls-tree", "-r", "--name-only", "data/signals").stdout.trim().split("\n"),
    commits: () => Number(git("rev-list", "--count", "data/signals").stdout) };
}

test("store: the first run starts the branch, the same day and Mac is replaced, nothing new makes no commit", () => {
  const b = bare();
  const now = Date.now(); // commit dates are the real clock's
  const put = (days) => store({ remote: b.remote, work: b.work(), days, config: STORE, now });
  assert.equal(put([day(), day({ machine: "it" })]).result, "pushed");
  assert.deepEqual(b.files(), ["signals/2026-12-11/it.json", "signals/2026-12-11/shopee.json"]);
  assert.equal(b.commits(), 1);
  const again = put([day()]);
  assert.deepEqual([again.result, again.runs, b.commits()], ["unchanged", 1, 1]);
  assert.equal(put([day({ skills: { b: 9 } })]).result, "pushed");
  assert.deepEqual(JSON.parse(b.show("signals/2026-12-11/shopee.json")), { v: 1, ...day({ skills: { b: 9 } }) });
  assert.equal(b.commits(), 2);
});

test("store: at most maxRunsPerDay commits a day", () => {
  const b = bare();
  const config = { ...STORE, maxRunsPerDay: 2 };
  const put = (n) => store({ remote: b.remote, work: b.work(), days: [day({ skills: { ab: n } })], config, now: Date.now() });
  put(1);
  assert.equal(put(2).runs, 2);
  assert.throws(() => put(3), /run cap: 2 commits on data\/signals today, at most 2; nothing written/);
  assert.equal(put(2).result, "unchanged", "a repeat is still answered");
  assert.equal(b.commits(), 2);
  // Tomorrow there is room again.
  assert.equal(store({ remote: b.remote, work: b.work(), days: [day({ skills: { ab: 4 } })], config, now: Date.now() + 86_400_000 }).result, "pushed");
});

test("store: another run pushed in between: fetched and done again once, both days kept; a second time fails", () => {
  const b = bare();
  const now = Date.now();
  const other = (n) => store({ remote: b.remote, work: b.work(), days: [day({ machine: "it", skills: { ab: n } })], config: STORE, now });
  other(1);
  const r = store({ remote: b.remote, work: b.work(), days: [day()], config: STORE, now, beforePush: (attempt) => attempt === 1 && other(2) });
  assert.deepEqual([r.result, r.attempts, b.commits()], ["pushed", 2, 3]);
  assert.deepEqual(b.files(), ["signals/2026-12-11/it.json", "signals/2026-12-11/shopee.json"]);
  assert.throws(() => store({ remote: b.remote, work: b.work(), days: [day({ machine: "content" })], config: STORE, now, beforePush: (a) => other(10 + a) }),
    /git push failed twice/);
});

test("store: day folders past keepDays go with the next change", () => {
  const b = bare();
  const at = (d) => Date.parse(`${d}T01:00:00Z`);
  const put = (d, now) => store({ remote: b.remote, work: b.work(), days: [day({ day: d })], config: CONFIG, now });
  put("2026-09-10", at("2026-09-11"));
  put("2026-09-11", at("2026-09-12"));
  assert.deepEqual(put("2026-12-10", at("2026-12-10")).pruned, ["2026-09-10"]); // 90 days before 10/12 is 11/09
  assert.deepEqual(b.files(), ["signals/2026-09-11/shopee.json", "signals/2026-12-10/shopee.json"]);
});

test("the stored files are checked again when read", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-signals-"));
  const put = (d, m, x) => {
    mkdirSync(join(dir, "signals", d), { recursive: true });
    writeFileSync(join(dir, "signals", d, `${m}.json`), typeof x === "string" ? x : JSON.stringify(x));
  };
  put("2026-12-11", "shopee", { v: 1, ...day() });
  put("2026-12-11", "it", { v: 1, ...day() }); // shopee's file under it
  put("2026-12-10", "content", "Lan");
  put("2026-12-01", "shopee", { v: 1, ...day({ day: "2026-12-01" }) }); // before the window
  const r = readDays(dir, CONFIG, { from: "2026-12-05", to: "2026-12-11" });
  assert.deepEqual(r.records, [day()]);
  assert.deepEqual(r.invalid.map((x) => x.file), ["2026-12-10/content.json", "2026-12-11/it.json"]);
  assert.ok(!JSON.stringify(r.invalid).includes("Lan"));
});

test("sf_signals.yaml and its script: payload through the environment only, checked before the key, code from main", () => {
  const live = (p) => readFileSync(join(ROOT, p), "utf8").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  const yaml = live(".harness/sf_signals.yaml");
  assert.deepEqual([...yaml.matchAll(/^.*variables\.payload.*$/gm)].map((m) => m[0].trim()), Array(2).fill("SF_PAYLOAD: <+pipeline.variables.payload>"));
  assert.deepEqual([...yaml.matchAll(/^\s+command: (.+)$/gm)].map((m) => m[1]).filter((c) => c !== "|-"), Array(2).fill("bash bin/cloud-signals.sh"));
  const steps = yaml.split("- step:");
  assert.equal(steps.length, 4);
  assert.doesNotMatch(steps[2], /secrets/, "the check step holds no secret");
  assert.match(steps[3], /condition: .*variables\.mode> == "write"/);
  assert.match(yaml, /build:\n\s+type: branch\n\s+spec:\n\s+branch: main/);
  assert.match(yaml, /<\+input>\.default\(dry\)\.allowedValues\(dry,write\)/);
  const sh = live("bin/cloud-signals.sh");
  assert.ok(sh.indexOf("signals.mjs check") < sh.indexOf("app-token.mjs"));
  assert.match(sh, /--repos skill-factory --permissions contents:write/);
  assert.doesNotMatch(sh, /SF_PAYLOAD|--force|push/, "the script never touches the payload");
  const spec = JSON.parse(readFileSync(join(ROOT, "infra/harness.json"), "utf8"));
  assert.ok(spec.pipelines.some((p) => p.identifier === "sf_signals"));
});

test("trg_sf_signals: a custom webhook for sf_signals only, mode fixed to write, nothing but the payload from the caller", () => {
  const yaml = readFileSync(join(ROOT, "infra/triggers/trg_sf_signals.yaml"), "utf8").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  const all = (re) => [...yaml.matchAll(re)].map((m) => m[1]);
  assert.deepEqual(all(/^\s*pipelineIdentifier: (.+)$/gm), ["sf_signals"]);
  assert.match(yaml, /inputYaml: \|\n\s+pipeline:\n\s+identifier: sf_signals\n/);
  assert.deepEqual(all(/^\s*pipelineBranchName: (.+)$/gm), ["main"]);
  assert.match(yaml, /type: Webhook\n\s+spec:\n\s+type: Custom\n/);
  assert.deepEqual([...yaml.matchAll(/- name: (\w+)\n\s+type: String\n\s+value: (.+)$/gm)].map((m) => [m[1], m[2]]),
    [["mode", "write"], ["payload", "<+trigger.payload.payload>"]]);
  assert.deepEqual(all(/(<\+[^>]*>)/g), ["<+trigger.payload.payload>", "<+trigger.payload.payload>"], "the condition and the input, no other expression");
  const rule = /key: <\+trigger\.payload\.payload>\r?\n\s+operator: Regex\r?\n\s+value: (\S+)/.exec(yaml);
  assert.ok(new RegExp(rule[1]).test(b64(payload(day()))) && !new RegExp(rule[1]).test('<+secrets.getValue("x")>'), "only base64url starts a run");
  const spec = JSON.parse(readFileSync(join(ROOT, "infra/harness.json"), "utf8"));
  assert.deepEqual(spec.triggers.filter((t) => t.pipeline === "sf_signals").map((t) => [t.identifier, t.file]), [["trg_sf_signals", "infra/triggers/trg_sf_signals.yaml"]]);
  // The pipeline asks for these two inputs and no third: a payload that breaks out of its place has nothing else to set.
  const inputs = readFileSync(join(ROOT, ".harness/sf_signals.yaml"), "utf8").split("\n").filter((l) => !/^\s*#/.test(l) && l.includes("<+input>"));
  assert.equal(inputs.length, 2);
});
