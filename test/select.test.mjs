// Loop A selection (Drive library -> GitHub SKILL.md -> layers 1/3 -> duplicates -> caps) without Google, GitHub or
// OpenClaw: Drive is a fake fetch, GitHub a local HTTP server, keys are generated per run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, createVerify, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { readDriveFile } from "../lib/drive.mjs";
import { loadLibraryOrNone } from "../lib/sources.mjs";
import { parseLibrary, reposByVideo, seconds, unescapeMarkdown } from "../lib/links.mjs";
import { gitBlobSha, licenceGate, mapLimit, readBlob, skillFiles } from "../lib/upstream.mjs";
import { findDuplicates, normName, skillsInDir } from "../lib/dedup.mjs";
import { loadRejected } from "../lib/checks.mjs";
import { appendLines, candidateStates, outcomeLines, outcomeOf, readState, stateKey } from "../lib/state.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const DAY = 86_400_000;
const skill = (name, description, body = "# Steps\n\nRead the brief, then write a short plan.\n") => `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;

// ---------- Drive ----------

function driveFixture({ content = "library text", md5 = undefined, size = undefined, status = 200, trashed = undefined } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const dir = tmp("sf-drive-");
  const keyFile = join(dir, "sa.json");
  writeFileSync(keyFile, JSON.stringify({ type: "service_account", client_email: "sa@p.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: "https://oauth2.googleapis.com/token" }));
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      const assertion = new URLSearchParams(init.body).get("assertion");
      const [h, c, s] = assertion.split(".");
      const ok = createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s, "base64url"));
      const claims = JSON.parse(Buffer.from(c, "base64url"));
      if (!ok || claims.scope !== "scope-x" || claims.aud !== url || claims.exp - claims.iat !== 3600) return new Response("{}", { status: 400 });
      return Response.json({ access_token: "tok-secret-123" });
    }
    if (init.headers?.authorization !== "Bearer tok-secret-123") return new Response("{}", { status: 401 });
    if (status !== 200) return Response.json({ error: { message: "The caller does not have permission" } }, { status });
    if (url.includes("alt=media")) return new Response(content);
    return Response.json({ id: "file-id-0001", name: "lib.md", size: String(size ?? Buffer.byteLength(content)), modifiedTime: "2026-11-10T00:00:00Z",
      md5Checksum: md5 ?? createHash("md5").update(content).digest("hex"), ...(trashed === undefined ? {} : { trashed }) });
  };
  return { keyFile, fetchFn, calls, opts: { fileId: "file-id-0001", keyFile, scope: "scope-x", maxBytes: 1000, timeoutMs: 5000, fetchFn } };
}

test("drive: signed JWT, Shared Drive flag, content checked against md5", async () => {
  const f = driveFixture({ content: "hello library" });
  const r = await readDriveFile(f.opts);
  assert.equal(r.text, "hello library");
  assert.equal(r.meta.name, "lib.md");
  assert.ok(f.calls.slice(1).every((c) => c.url.includes("supportsAllDrives=true")));
});

test("drive: refuses a changed file, an oversized file, and never puts the token in an error", async () => {
  await assert.rejects(readDriveFile(driveFixture({ md5: "0".repeat(32) }).opts), /checksum/);
  await assert.rejects(readDriveFile(driveFixture({ size: 5000 }).opts), /limit 1000/);
  const denied = await readDriveFile(driveFixture({ status: 403 }).opts).catch((e) => e);
  assert.match(denied.message, /HTTP 403 The caller does not have permission/);
  assert.doesNotMatch(denied.message, /tok-secret/);
  const f = driveFixture();
  writeFileSync(f.keyFile, JSON.stringify({ ...JSON.parse(readFileSync(f.keyFile, "utf8")), token_uri: "https://evil.example/token" }));
  await assert.rejects(readDriveFile(f.opts), /unexpected token_uri/);
});

test("drive: a file in the trash is not read", async () => {
  const f = driveFixture({ trashed: true });
  await assert.rejects(readDriveFile(f.opts), /in the trash/);
  assert.ok(!f.calls.some((c) => c.url.includes("alt=media")), "content not downloaded");
  assert.equal((await readDriveFile(driveFixture({ trashed: false }).opts)).text, "library text");
});

test("library: Drive unable to give it leaves the run to the other sources; a local file or a changed format still fail", async () => {
  const sources = JSON.parse(readFileSync(join(ROOT, "config/sources.json"), "utf8"));
  const none = await loadLibraryOrNone({ ...sources, drive: { ...sources.drive, keyFile: join(tmp("sf-nokey-"), "absent.json") } });
  assert.deepEqual([none.records, none.drive, none.buckets], [[], null, { repo: 0, long: 0, short: 0 }]);
  assert.match(none.missing, /absent\.json/);
  await assert.rejects(loadLibraryOrNone(sources, join(tmp("sf-nolib-"), "absent.md")), /ENOENT/);
  const few = join(tmp("sf-fewlib-"), "lib.md");
  writeFileSync(few, "# nothing here\n");
  await assert.rejects(loadLibraryOrNone(sources, few), (e) => e.code === "LIBRARY_FORMAT");
});

// ---------- Library ----------

const record = (id, { title = "Tool", creator = "AI News \\- Daily", duration = "00:02:56.433", extra = "", transcript = "" } = {}) => `
Video record: ${id}

# ${title}

• Video ID: ${id}
• Source video: [https\\://www\\.facebook.com/watch/?v=${id}](https://www.facebook.com/watch/?v=${id})
• Creator: ${creator}
• Duration: ${duration}
• Content language: vi
• Analysis status: original analysis available

## Original content analysis

${extra}
${transcript ? `## Full transcript\n\n${transcript}\n` : ""}`;

const LONG_TRANSCRIPT = Array.from({ length: 30 }, (_, i) => `[00:00:${String(i).padStart(2, "0")}] câu nói thứ ${i} về quy trình vận hành backend`).join("\n");

test("library: records, escapes undone, buckets by repository and transcript", () => {
  const text = `Published video records\n\n275. <www.facebook.com>\n${record("1111111111", { extra: "Repo: [https\\://github\\.com/Acme/Pack](https://github.com/Acme/Pack)" })}`
    + `${record("2222222222", { duration: "00:03:10", transcript: LONG_TRANSCRIPT })}${record("3333333333", { duration: "00:00:20" })}${record("1111111111")}`;
  const { records, duplicateIds } = parseLibrary(text, { longSeconds: 60, longTranscriptChars: 800 });
  assert.deepEqual(records.map((r) => [r.videoId, r.bucket]), [["1111111111", "repo"], ["2222222222", "long"], ["3333333333", "short"]]);
  assert.deepEqual(duplicateIds, ["1111111111"]);
  assert.deepEqual(records[0].repos, ["acme/pack"]);
  assert.equal(records[0].creator, "AI News - Daily");
  assert.equal(records[0].title, "Tool");
  assert.ok(records[1].transcriptChars >= 800);
  assert.deepEqual([...reposByVideo(records)], [["acme/pack", ["1111111111"]]]);
  assert.equal(seconds("00:02:56.5"), 176.5);
  assert.equal(seconds("n/a"), 0);
  assert.equal(unescapeMarkdown("https\\://www\\.x\\_y"), "https://www.x_y");
});

// ---------- GitHub upstream ----------

test("upstream: git blob SHA, licence gate, standalone skills, pinned and verified reads", async () => {
  assert.equal(gitBlobSha(Buffer.alloc(0)), "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
  const now = Date.parse("2026-11-16T00:00:00Z");
  const opts = { licences: ["MIT", "Apache-2.0"], maxIdleDays: 365, now };
  const base = { private: false, archived: false, disabled: false, licence: "MIT", pushedAt: "2026-10-01T00:00:00Z" };
  assert.equal(licenceGate(base, opts), null);
  assert.match(licenceGate({ ...base, licence: "NOASSERTION" }, opts), /NOASSERTION not on the allowlist/);
  assert.match(licenceGate({ ...base, licence: null }, opts), /licence none/);
  assert.match(licenceGate({ ...base, archived: true }, opts), /archived/);
  assert.match(licenceGate({ ...base, pushedAt: "2024-01-01T00:00:00Z" }, opts), /no push for \d+ days/);
  assert.match(licenceGate({ missing: true }, opts), /not found/);
  assert.match(licenceGate({ ...base, private: true }, opts), /private/);

  const sha = (s) => gitBlobSha(Buffer.from(s));
  const files = { "skills/a/SKILL.md": "a", "skills/b/SKILL.md": "b", "skills/b/scripts/run.sh": "x", "skills/c/SKILL.md": "c",
    "skills/c/README.md": "r", "skills/c/LICENSE": "MIT root text", "skills/e/SKILL.md": "e", "skills/e/LICENSE": "Proprietary",
    "skills/f/SKILL.md": "f", "skills/g h/SKILL.md": "g", "LICENSE": "MIT root text", "NOTICE": "Acme notice", "license-checker.js": "x",
    "packs/x/LICENSE": "Other terms", "packs/x/skills/y/SKILL.md": "y", "packs/z/NOTICE": "Acme notice", "packs/z/skills/w/SKILL.md": "w",
    "packs/r/LICENSES/GPL-3.0.txt": "GPL", "packs/r/skills/q/SKILL.md": "q", "packs/c/COPYRIGHT": "(c) Other", "packs/c/skills/k/SKILL.md": "k" };
  const tree = Object.entries(files).map(([path, content]) => ({ path, type: "blob", mode: "100644", sha: sha(content), size: content.length }));
  tree.push({ path: "skills/d/SKILL.md", type: "blob", mode: "120000", sha: sha("../a/SKILL.md"), size: 13 });
  tree.push({ path: "skills/f/vendor", type: "commit", mode: "160000", sha: "e".repeat(40) });
  const commit = "c".repeat(40);
  const gh = {
    api: async (path) => (path.includes("/branches/") ? { commit: { sha: commit, commit: { tree: { sha: "d".repeat(40) } } } } : { tree, truncated: false }),
    raw: async (_repo, at, path) => (at === commit && files[path] !== undefined ? Buffer.from(path === "skills/a/SKILL.md" ? "tampered" : files[path]) : null),
  };
  const info = { fullName: "acme/pack", defaultBranch: "main" };
  const listing = await skillFiles(gh, info, { ignore: ["README.md", "LICENSE"] });
  assert.equal(listing.commit, commit);
  assert.deepEqual(listing.skills.map((s) => [s.path, s.standalone, s.otherFiles, s.ownLicence, s.plainPath]), [
    ["skills/a/SKILL.md", true, 0, false, true], ["skills/b/SKILL.md", false, 1, false, true],
    ["skills/c/SKILL.md", true, 0, false, true], // same licence blob as the repository: fine
    ["skills/e/SKILL.md", true, 0, true, true], // its own, different licence
    ["skills/f/SKILL.md", false, 1, false, true], // a submodule next to it
    ["skills/g h/SKILL.md", true, 0, false, false], // a space in the path
    ["packs/x/skills/y/SKILL.md", true, 0, true, true], // a different licence in a folder above it
    ["packs/z/skills/w/SKILL.md", true, 0, false, true], // a copy of the root NOTICE above it: fine
    ["packs/r/skills/q/SKILL.md", true, 0, true, true], // REUSE: packs/r/LICENSES/ sets the terms of packs/r
    ["packs/c/skills/k/SKILL.md", true, 0, true, true], // a COPYRIGHT file above it
    ["skills/d/SKILL.md", false, 0, false, true], // a symlink
  ]);
  assert.deepEqual(listing.licenceFiles.map((f) => [f.path, f.licence]), [["LICENSE", true], ["NOTICE", false]], "license-checker.js is not shipped");
  assert.equal((await readBlob(gh, info, commit, listing.licenceFiles[0])).toString(), "MIT root text");
  await assert.rejects(readBlob(gh, info, commit, listing.skills[0]), /does not match its git blob SHA/);
  await assert.rejects(skillFiles({ ...gh, api: async (p) => (p.includes("/branches/") ? gh.api(p) : { tree, truncated: true }) }, info, { ignore: [] }), /truncated/);
  assert.deepEqual(await mapLimit([3, 1, 2], 2, async (x) => x * 10), [30, 10, 20]);
  assert.throws(() => loadRejected("acme/pack\nnot a slug"), /line 2/);
});

// ---------- Duplicates ----------

test("dedup: same file, same normalised name, near-identical description, greedy within the run", () => {
  const dir = tmp("sf-corpus-");
  mkdirSync(join(dir, "seo", ".git"), { recursive: true });
  writeFileSync(join(dir, "seo", "SKILL.md"), skill("seo-audit", "Audit a website for search engine optimisation issues and write a fix list"));
  writeFileSync(join(dir, "seo", ".git", "SKILL.md"), skill("hidden", "never read"));
  const existing = skillsInDir(dir, "local");
  assert.deepEqual(existing.map((e) => [e.name, e.where]), [["seo-audit", "local/seo/SKILL.md"]]);
  const filler = [
    { name: "shop-reply", description: "Reply to Shopee shop customer chats politely", blob: "b1", where: "repo/x" },
    { name: "video-cut", description: "Cut a long livestream video into short clips", blob: "b2", where: "repo/y" },
  ];
  const corpus = [...existing, ...filler];
  const c = (key, name, description, blob = key) => ({ key, name, description, blob, where: key });
  const res = findDuplicates([
    c("same-file", "other-name", "whatever", existing[0].blob),
    c("same-name", "SEO_Audit", "something else entirely"),
    c("near", "website-seo-review", "Audit a website for search engine optimisation issues and write the fix list"),
    c("new-a", "ad-budget-plan", "Plan a monthly TikTok ads budget per campaign"),
    c("new-b", "ad-budget-planner", "Plan a monthly TikTok ads budget per campaign"),
    c("unrelated", "db-index-advice", "Suggest PostgreSQL indexes from slow query logs"),
  ], corpus, { duplicateAt: 0.8, similarShown: 2 });
  assert.match(res.get("same-file").duplicate, /same file as local\/seo/);
  assert.match(res.get("same-name").duplicate, /same name as local\/seo/);
  assert.match(res.get("near").duplicate, /too close to local\/seo/);
  assert.equal(res.get("new-a").duplicate, null);
  assert.match(res.get("new-b").duplicate, /too close to candidate new-a/);
  assert.equal(res.get("unrelated").duplicate, null);
  assert.ok(res.get("unrelated").similar[0].score < 0.3);
  assert.equal(res.get("unrelated").similar.length, 2);
  assert.equal(normName("Đặt-Lịch_Live"), "datlichlive");
});

// ---------- State shared with factory.mjs ----------

test("state: factory outcomes close or free a candidate, selections wait in flight, bad lines are counted", () => {
  const blob = "a".repeat(40);
  const at = (n) => ({ repo: "Acme/Pack", path: `skills/${n}/SKILL.md`, blob });
  const sel = (n, date, run) => ({ kind: "candidate", status: "selected", date, ...(run ? { run } : {}), name: n, ...at(n) });
  const out = (n, result, selectRun) => ({ kind: "outcome", result, ...(selectRun ? { selectRun } : {}), ...at(n) });
  const lines = [
    sel("released", "2026-11-10"), out("released", "released"),
    sel("refused", "2026-11-10"), out("refused", "refused"), sel("refused", "2026-11-15"), // closed stays closed
    sel("deferred", "2026-11-15"), out("deferred", "deferred"),
    sel("errors", "2026-11-12"), out("errors", "error"), out("errors", "error"), sel("errors", "2026-11-16"), out("errors", "error"),
    sel("one-error", "2026-11-16"), out("one-error", "error"),
    sel("waiting", "2026-11-15"), // yesterday, no outcome yet: on its way
    sel("lost", "2026-11-13"), // three days without an outcome: lost (one error), free again
    sel("lost-thrice", "2026-11-01"), sel("lost-thrice", "2026-11-05"), sel("lost-thrice", "2026-11-10"), // never answered: closed
    sel("bad-date", "someday"), // lost, not on its way for ever
    // Copy A was lost, copy B is on its way; a late outcome for A cannot free B, but a final one still closes the skill.
    sel("stale", "2026-11-13", "20261113000000"), sel("stale", "2026-11-15", "20261115000000"), out("stale", "deferred", "20261113000000"),
    sel("stale-final", "2026-11-13", "20261113000000"), sel("stale-final", "2026-11-15", "20261115000000"), out("stale-final", "refused", "20261113000000"),
    out("unrecorded", "released"), // the factory released a dry-run selection
    // Three errors 25 days ago: the cooldown is over, one more try; failing that try closes it for another cooldown.
    sel("cooled", "2026-10-20"), { ...out("cooled", "error"), date: "2026-10-20" }, { ...out("cooled", "error"), date: "2026-10-21" },
    { ...out("cooled", "error"), date: "2026-10-22" },
    sel("cooled-again", "2026-10-20"), out("cooled-again", "error"), out("cooled-again", "error"), out("cooled-again", "error"),
    sel("cooled-again", "2026-11-15"), { ...out("cooled-again", "error"), date: "2026-11-15" },
    sel("cooled-final", "2026-10-01"), out("cooled-final", "error"), out("cooled-final", "error"), out("cooled-final", "refused"),
    sel("undated", "someday"), out("undated", "error"), out("undated", "error"), out("undated", "error"), // no date to count from
    // One error with a broken date keeps it closed even though the others are old enough.
    sel("mixed-dates", "2026-10-01"), { ...out("mixed-dates", "error"), date: "2026-10-01" }, { ...out("mixed-dates", "error"), date: "2026-10-02" },
    { ...out("mixed-dates", "error"), date: "2026-13-01" },
    sel("day-13", "2026-11-03"), out("day-13", "error"), out("day-13", "error"), out("day-13", "error"), // reopens tomorrow
    sel("day-14", "2026-11-02"), out("day-14", "error"), out("day-14", "error"), out("day-14", "error"), // reopens today
    { kind: "outcome", result: "maybe", ...at("x") }, { kind: "candidate", status: "selected" }, { kind: "note" },
  ];
  const { keys, ignored } = candidateStates(lines, { maxErrors: 3, inFlightDays: 2, errorCooldownDays: 14, today: "2026-11-16" });
  const view = (n) => {
    const s = keys.get(stateKey("acme/pack", `skills/${n}/SKILL.md`, blob));
    return [s.closed, s.inFlight, s.last, s.errors];
  };
  assert.deepEqual(Object.fromEntries(["released", "refused", "deferred", "errors", "one-error", "waiting", "lost", "lost-thrice", "bad-date",
    "stale", "stale-final", "unrecorded", "cooled", "cooled-again", "cooled-final", "undated", "mixed-dates", "day-13", "day-14"].map((n) => [n, view(n)])), {
    released: [true, false, "released", 0], refused: [true, false, "refused", 0], deferred: [false, false, "deferred", 0],
    errors: [true, false, "error", 3], "one-error": [false, false, "error", 1], waiting: [false, true, null, 0], lost: [false, false, null, 1],
    "lost-thrice": [true, false, null, 3], "bad-date": [false, false, null, 1], stale: [false, true, null, 1], "stale-final": [true, false, null, 1],
    unrecorded: [true, false, "released", 0], cooled: [false, false, "error", 3], "cooled-again": [true, false, "error", 4],
    "cooled-final": [true, false, "refused", 2], undated: [true, false, "error", 3], "mixed-dates": [true, false, "error", 3],
    "day-13": [true, false, "error", 3], "day-14": [false, false, "error", 3] });
  const reopens = (n) => keys.get(stateKey("acme/pack", `skills/${n}/SKILL.md`, blob)).reopensOn;
  assert.deepEqual(["errors", "lost-thrice", "cooled", "cooled-again", "cooled-final", "undated", "mixed-dates", "day-13", "day-14"].map(reopens),
    ["2026-11-30", "2026-11-24", null, "2026-11-29", null, null, null, "2026-11-17", null]);
  assert.equal(ignored, 3);

  assert.deepEqual(["released", "refused-by-reviewer", "refused-name-used-in-IT-skills", "skipped-already-in-repo", "deferred-daily-limit",
    "paused", "error", "something-new", "ready-dry-run"].map(outcomeOf),
  ["released", "refused", "refused", "refused", "deferred", "deferred", "error", "error", null]);
  const up = { repo: "Acme/Pack", path: "skills/a/SKILL.md", blob: "b".repeat(40), selectRun: "20261116000000" };
  const made = outcomeLines([
    { slug: "a", status: "released", target: "it", upstream: up, tag: "Ver1.2.3" },
    { slug: "manual", status: "refused-by-reviewer" }, // import-manual: no upstream
    { slug: "dry", status: "ready-dry-run", upstream: up },
    { slug: "stopped", status: "staged", upstream: up }, // the run stopped before deciding
    { slug: "bad", status: "refused-by-sandbox", upstream: { ...up, path: "../etc/passwd" } },
    { slug: "bad-run", status: "refused-by-sandbox", upstream: { ...up, selectRun: "yesterday" } },
  ], { date: "2026-11-16", run: "20261116010000" });
  assert.deepEqual(made.lines.map((l) => [l.name, l.result]), [["a", "released"], ["stopped", "error"]]);
  assert.deepEqual(made.lines[0], { kind: "outcome", date: "2026-11-16", run: "20261116010000", repo: "acme/pack", path: "skills/a/SKILL.md",
    blob: "b".repeat(40), selectRun: "20261116000000", name: "a", status: "released", result: "released", target: "it", tag: "Ver1.2.3" });
  assert.deepEqual(made.skipped, ["bad", "bad-run"]);

  const file = join(tmp("sf-state-"), "state", "sources.jsonl");
  appendLines(file, [{ a: 1 }]);
  appendFileSync(file, '{"cut":'); // a writer stopped mid-line
  appendLines(file, [{ b: 2 }]);
  appendLines(file, []);
  assert.deepEqual(readState(file), { lines: [{ a: 1 }, { b: 2 }], unreadable: 1 });
});

test("state: library videos are keyed by video ID next to upstream files", () => {
  const blob = "c".repeat(40);
  const lines = [
    { kind: "candidate", status: "selected", date: "2026-11-10", run: "20261110000000", video: "1234567890", name: "v1" },
    { kind: "outcome", result: "released", video: "1234567890", selectRun: "20261110000000" },
    { kind: "candidate", status: "selected", date: "2026-11-16", video: "2222222222", name: "v2" },
    { kind: "candidate", status: "selected", date: "2026-11-16", video: "abc", name: "bad-id" },
    { kind: "candidate", status: "selected", date: "2026-11-16", video: "3333333333", repo: "Acme/Pack", name: "half" }, // partial repo key
    { kind: "candidate", status: "selected", date: "2026-11-16", video: "4444444444", repo: "Acme/Pack", path: "s/SKILL.md", blob, name: "both" },
    { kind: "candidate", status: "selected", date: "2026-11-16", video: "5555555555", repo: null, name: "null-repo" },
  ];
  const { keys, ignored } = candidateStates(lines, { maxErrors: 3, inFlightDays: 2, errorCooldownDays: 14, today: "2026-11-16" });
  assert.equal(ignored, 2);
  assert.deepEqual([...keys.keys()], ["video|1234567890", "video|2222222222", stateKey("Acme/Pack", "s/SKILL.md", blob), "video|5555555555"]);
  assert.deepEqual([keys.get("video|1234567890").closed, keys.get("video|2222222222").inFlight], [true, true]);

  const made = outcomeLines([
    { slug: "drafted", status: "refused-by-review", target: null, source: { video: "2222222222", selectRun: "20261116000000" } },
    { slug: "bad-video", status: "released", source: { video: "22-22" } },
    { slug: "bad-run", status: "released", source: { video: "2222222222", selectRun: 5 } },
    { slug: "both", status: "released", upstream: { repo: "Acme/Pack", path: "s/SKILL.md", blob }, source: { video: "4444444444" } },
  ], { date: "2026-11-16", run: "20261116010000" });
  assert.deepEqual(made.lines[0], { kind: "outcome", date: "2026-11-16", run: "20261116010000", video: "2222222222", selectRun: "20261116000000",
    name: "drafted", status: "refused-by-review", result: "refused", target: null });
  assert.equal(made.lines[1].repo, "acme/pack", "a GitHub file keeps its upstream key");
  assert.equal(made.lines[1].video, undefined);
  assert.deepEqual(made.skipped, ["bad-video", "bad-run"]);
});

// ---------- select-skills end to end ----------

const run = promisify(execFile);

function fakeGitHub(repos) {
  const routes = new Map();
  for (const [slug, r] of Object.entries(repos)) {
    const commit = createHash("sha1").update(slug).digest("hex");
    const treeSha = createHash("sha1").update(`${slug}-tree`).digest("hex");
    routes.set(`/repos/${slug}`, { full_name: slug, private: false, archived: false, pushed_at: new Date(Date.now() - 10 * DAY).toISOString(),
      license: r.licence ? { spdx_id: r.licence } : null, default_branch: "main", stargazers_count: r.stars ?? 0,
      ...(r.parent ? { fork: true, parent: { full_name: r.parent }, source: { full_name: r.parent } } : {}) });
    routes.set(`/repos/${slug}/branches/main`, { commit: { sha: commit, commit: { tree: { sha: treeSha } } } });
    routes.set(`/repos/${slug}/git/trees/${treeSha}?recursive=1`, { truncated: false, tree: Object.entries(r.files ?? {}).map(([path, content]) => ({
      path, type: "blob", mode: "100644", sha: gitBlobSha(Buffer.from(content)), size: Buffer.byteLength(content) })) });
    for (const [path, content] of Object.entries(r.files ?? {})) routes.set(`/raw/${slug}/${commit}/${path}`, content);
  }
  const server = createServer((req, res) => {
    const body = routes.get(req.url);
    if (body === undefined) return res.writeHead(404).end("{}");
    res.writeHead(200, { "content-type": typeof body === "string" ? "text/plain" : "application/json" });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

test("select-skills: licence, standalone, layer 3, duplicates, caps, --record, then factory outcomes close or free a selection", async () => {
  const pack = {
    licence: "MIT", stars: 5,
    files: {
      LICENSE: "MIT License\n\nCopyright (c) 2025 Acme Inc.\n",
      "skills/seo-check/SKILL.md": skill("page-check", "Check a web page for slow loading problems and list fixes"),
      "skills/seo-meta/SKILL.md": skill("meta-tags-review", "Review HTML meta tags and Open Graph previews of a page"),
      "skills/own-lic/SKILL.md": skill("own-licence", "Comes with a licence of its own"),
      "skills/own-lic/LICENSE": "All rights reserved",
      "skills/tiktok-live-plan/SKILL.md": skill("tiktok-live-plan", "Plan a TikTok livestream run sheet for a product launch"),
      "skills/tiktok-shop-reply/SKILL.md": skill("tiktok-shop-reply", "Draft replies to TikTok shop buyer questions about delivery"),
      "skills/with-scripts/SKILL.md": skill("with-scripts", "Needs its helper files"),
      "skills/with-scripts/helper.txt": "helper",
      "skills/bash-heavy/SKILL.md": skill("bash-heavy", "Runs a shell block", "# Steps\n\n```bash\nls\n```\n"),
      "skills/local-copy/SKILL.md": skill("local-helper", "A copy of a skill this Mac already has"),
    },
  };
  const pack2 = { licence: "Apache-2.0", files: { LICENSE: "Apache License\nVersion 2.0, January 2004\n",
    "seo/SKILL.md": skill("page-check", "Check a web page for slow loading problems and list the fixes") } };
  const server = await fakeGitHub({ "acme/pack": pack, "acme/pack2": pack2, "acme/nolicence": { licence: null },
    "acme/forked": { licence: "MIT", parent: "alessandroz/lazagne", files: { "s/SKILL.md": skill("forked-skill", "Same code as a rejected repository") } },
    "acme/oddlicence": { licence: "MIT", files: { LICENSE: "MIT License\n<script src=x></script>\n", "x/SKILL.md": skill("odd-licence", "Draft a weekly warehouse stock count sheet") } },
    // Linked by more videos than acme/pack, so it ranks first: without a licence file it must not take the name
    // meta-tags-review away from acme/pack's skill in the duplicate check.
    "acme/nolicfile": { licence: "MIT", files: { "y/SKILL.md": skill("meta-tags-review", "Summarise supplier invoices into a payment calendar") } },
    "acme/noticeonly": { licence: "MIT", files: { NOTICE: "Acme notice\n", "n/SKILL.md": skill("notice-only", "Plan a quarterly office supplies order list") } } });
  const port = server.address().port;
  try {
    const dir = tmp("sf-select-");
    const local = join(dir, "local");
    mkdirSync(join(local, "local-helper"), { recursive: true });
    writeFileSync(join(local, "local-helper", "SKILL.md"), skill("local-helper", "Helps with local things"));
    const library = join(dir, "library.md");
    writeFileSync(library, [
      record("1000000001", { extra: "https://github.com/acme/pack and https://github.com/alessandroz/lazagne https://github.com/acme/nolicfile" }),
      record("1000000002", { extra: "https://github.com/acme/pack https://github.com/acme/nolicence https://github.com/acme/nolicfile" }),
      record("1000000003", { extra: "https://github.com/acme/pack2 https://github.com/acme/forked https://github.com/acme/oddlicence https://github.com/acme/nolicfile https://github.com/acme/noticeonly" }),
      record("1000000004", { duration: "00:00:30" }),
    ].join("\n"));
    // The real pause file of the machine running the tests must not matter.
    const factory = { ...JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8")), pauseFile: join(dir, "PAUSE") };
    const configFile = join(dir, "factory.json");
    writeFileSync(configFile, JSON.stringify({ ...factory, stateFile: join(dir, "published.jsonl") }));
    const sources = JSON.parse(readFileSync(join(ROOT, "config/sources.json"), "utf8"));
    const stateFile = join(dir, "state", "sources.jsonl");
    const writeSources = (name, { github = {}, ...over } = {}) => {
      const file = join(dir, `${name}.json`);
      writeFileSync(file, JSON.stringify({
        ...sources, library: { ...sources.library, minRecords: 1 },
        github: { ...sources.github, apiBase: `http://127.0.0.1:${port}`, rawBase: `http://127.0.0.1:${port}/raw`, tokenFile: null, ...github },
        corpus: { targetRepos: false, localDirs: [local] }, stateFile,
        // The real config's Drive sources would be read over the network: this run uses the library alone.
        select: { ...sources.select, perTarget: 1, unrouted: 4, perSourceRepo: 3, maxPerRun: 20 }, repoSources: [], ...over,
      }));
      return file;
    };
    const sourcesFile = writeSources("sources");
    const select = (out, ...extra) => run(process.execPath, [join(ROOT, "bin/select-skills.mjs"), "--out", out, "--library", library,
      "--sources", sourcesFile, "--config", configFile, ...extra]);

    const out1 = join(dir, "run-1");
    const { stdout } = await select(out1);
    assert.match(stdout, /dry run: state not recorded/);
    const report = JSON.parse(readFileSync(join(out1, "select-report.json"), "utf8"));
    assert.deepEqual(report.library.buckets, { repo: 3, long: 0, short: 1 });
    const repoStatus = Object.fromEntries(report.repos.map((r) => [r.slug, r.status === "ok" ? "ok" : r.reason]));
    assert.equal(repoStatus["acme/pack"], "ok");
    assert.equal(repoStatus["alessandroz/lazagne"], "on the rejected list");
    assert.match(repoStatus["acme/nolicence"], /licence none/);
    assert.equal(repoStatus["acme/forked"], "fork of alessandroz/lazagne, which is on the rejected list");
    const status = Object.fromEntries(report.candidates.map((c) => [`${c.repo}/${c.path}`, c.status]));
    assert.deepEqual(status, {
      "acme/pack/skills/seo-check/SKILL.md": "selected",
      "acme/pack/skills/seo-meta/SKILL.md": "selected",
      "acme/pack/skills/own-lic/SKILL.md": "refused-own-licence",
      "acme/pack/skills/tiktok-live-plan/SKILL.md": "selected",
      "acme/pack/skills/tiktok-shop-reply/SKILL.md": "deferred-cap",
      "acme/pack/skills/with-scripts/SKILL.md": "refused-not-standalone",
      "acme/pack/skills/bash-heavy/SKILL.md": "refused-layer3",
      "acme/pack/skills/local-copy/SKILL.md": "refused-duplicate",
      "acme/pack2/seo/SKILL.md": "refused-duplicate",
      "acme/oddlicence/x/SKILL.md": "refused-licence-file",
      "acme/nolicfile/y/SKILL.md": "refused-licence-file",
      "acme/noticeonly/n/SKILL.md": "refused-licence-file",
    });
    const reasonOf = (repo) => report.candidates.find((c) => c.repo === repo).reason;
    assert.match(reasonOf("acme/oddlicence"), /^LICENSE: active html element/);
    assert.match(reasonOf("acme/nolicfile"), /no licence text \(LICENSE, COPYING\) at the repository root/);
    assert.match(reasonOf("acme/noticeonly"), /no licence text/, "a NOTICE alone is not the licence");
    assert.match(report.candidates.find((c) => c.repo === "acme/pack2").reason, /same name as candidate acme\/pack\/skills\/seo-check/);

    // What factory.mjs reads: report.json with staged entries pointing at SKILL.md + PROVENANCE.md.
    const staged = JSON.parse(readFileSync(join(out1, "report.json"), "utf8")).results;
    assert.deepEqual(staged.map((r) => [r.slug, r.status, r.target]),
      [["page-check", "staged", null], ["meta-tags-review", "staged", null], ["tiktok-live-plan", "staged", "tiktok"]]);
    assert.ok(staged[0].dir.startsWith("unrouted/skills/"));
    const provenance = readFileSync(join(out1, staged[2].dir, "PROVENANCE.md"), "utf8");
    assert.match(provenance, /## Upstream/);
    assert.match(provenance, new RegExp(staged[2].upstream.commit));
    assert.match(provenance, new RegExp(`Licence files shipped with the skill, .*: \`LICENSE\` blob \`${gitBlobSha(Buffer.from(pack.files.LICENSE))}\``));
    assert.doesNotMatch(provenance, /Copyright|Acme Inc/, "licence text is shipped as its own file, not quoted");
    assert.equal(readFileSync(join(out1, staged[2].dir, "LICENSE"), "utf8"), pack.files.LICENSE);
    // Identifiers are written whole, however long the pinned URL gets.
    const pinned = `https://github.com/acme/pack/blob/${staged[2].upstream.commit}/skills/tiktok-live-plan/SKILL.md`;
    assert.ok(pinned.length > 100 && provenance.includes(`Pinned URL: \`${pinned}\``));
    assert.ok(existsSync(join(out1, staged[0].dir, "SKILL.md")));
    assert.equal(existsSync(stateFile), false);

    await select(join(dir, "run-2"), "--record");
    assert.equal(readFileSync(stateFile, "utf8").trim().split("\n").length, 3);
    await select(join(dir, "run-3"));
    const third = JSON.parse(readFileSync(join(dir, "run-3", "select-report.json"), "utf8"));
    const after = Object.fromEntries(third.candidates.map((c) => [`${c.repo}/${c.path}`, c.status]));
    assert.equal(after["acme/pack/skills/seo-check/SKILL.md"], "skipped-in-flight");
    assert.equal(after["acme/pack/skills/tiktok-shop-reply/SKILL.md"], "selected");
    assert.match(third.candidates.find((c) => c.repo === "acme/pack2").reason, /same name as selected/);
    // Recorded and without a factory outcome: still on its way to the factory, so it uses up the room.
    assert.deepEqual([third.state.inFlight, third.room], [3, 17]);

    // What factory.mjs --publish appends (from run-2's report.json): released closes, deferred and errors free them again,
    // ahead of new candidates. perTarget is 1, so the TikTok skill selected before wins over the new one.
    const today = new Date().toISOString().slice(0, 10);
    const decided = { "page-check": "released", "meta-tags-review": "deferred-daily-limit", "tiktok-live-plan": "error" };
    const run2 = JSON.parse(readFileSync(join(dir, "run-2", "report.json"), "utf8")).results;
    appendLines(stateFile, outcomeLines(run2.map((r) => ({ slug: r.slug, status: decided[r.slug], upstream: r.upstream })), { date: today, run: "t" }).lines);
    await select(join(dir, "run-5"));
    const fifth = JSON.parse(readFileSync(join(dir, "run-5", "select-report.json"), "utf8"));
    const statusOf5 = Object.fromEntries(fifth.candidates.map((c) => [c.path, c.status]));
    assert.equal(statusOf5["skills/seo-check/SKILL.md"], "skipped-decided-before");
    assert.equal(statusOf5["skills/tiktok-shop-reply/SKILL.md"], "deferred-cap");
    assert.deepEqual(fifth.candidates.filter((c) => c.status === "selected").map((c) => [c.slug, c.retryReason]),
      [["meta-tags-review", "deferred"], ["tiktok-live-plan", "error"]]);
    assert.deepEqual([fifth.state.inFlight, fifth.state.closed, fifth.room], [0, 1, 20]);

    // Room 2 (18 released today), perSourceRepo 2: departments take turns, so the second unrouted skill of the
    // same repository cannot use up the repository's quota before TikTok gets one.
    const busyConfig = join(dir, "factory-busy.json");
    writeFileSync(join(dir, "published-busy.jsonl"), Array.from({ length: 18 }, (_, i) => JSON.stringify({ date: today, slug: `old-${i}` })).join("\n"));
    writeFileSync(busyConfig, JSON.stringify({ ...factory, stateFile: join(dir, "published-busy.jsonl") }));
    const turns = writeSources("turns", { stateFile: join(dir, "state", "turns.jsonl"), select: { ...sources.select, perTarget: 3, unrouted: 4, perSourceRepo: 2, maxPerRun: 20 } });
    await run(process.execPath, [join(ROOT, "bin/select-skills.mjs"), "--out", join(dir, "run-4"), "--library", library, "--sources", turns, "--config", busyConfig]);
    const fourth = JSON.parse(readFileSync(join(dir, "run-4", "select-report.json"), "utf8"));
    assert.equal(fourth.limit, 2);
    assert.deepEqual(fourth.candidates.filter((c) => c.status === "selected").map((c) => c.slug), ["page-check", "tiktok-live-plan"]);

    // While the pause file is there nothing is selected: the factory would only defer it again after its AI turns.
    writeFileSync(factory.pauseFile, "");
    const { stdout: pausedOut } = await select(join(dir, "run-6"));
    const sixth = JSON.parse(readFileSync(join(dir, "run-6", "select-report.json"), "utf8"));
    assert.deepEqual([sixth.paused, sixth.limit, sixth.funnel.selected ?? 0], [true, 0, 0]);
    assert.match(pausedOut, /paused: .* exists, nothing selected/);

    // The token is checked before use and never printed; the write token is refused outright.
    const badToken = join(dir, "bad-token");
    writeFileSync(badToken, "ghp_looks_wrong because\nit has two lines");
    const withToken = (name, tokenFile, config = configFile) => run(process.execPath, [join(ROOT, "bin/select-skills.mjs"), "--out", join(dir, name),
      "--library", library, "--sources", writeSources(name, { github: { tokenFile } }), "--config", config]).then(() => assert.fail("should stop"), (e) => e.stderr);
    const badErr = await withToken("bad", badToken);
    assert.match(badErr, /does not look like a GitHub token \(value not shown\)/);
    assert.doesNotMatch(badErr, /looks_wrong|two lines/);
    const writeToken = join(dir, "github-write-token");
    writeFileSync(writeToken, `ghp_${"a".repeat(36)}`);
    assert.match(await withToken("write", writeToken), /must be the read-only token/);
    // A copy of the write token under another name is the write token too.
    const tokenConfig = join(dir, "factory-token.json");
    writeFileSync(tokenConfig, JSON.stringify({ ...factory, stateFile: join(dir, "published.jsonl"), git: { ...factory.git, tokenFile: writeToken } }));
    writeFileSync(join(dir, "read-token"), `ghp_${"a".repeat(36)}\n`);
    const copyErr = await withToken("copy", join(dir, "read-token"), tokenConfig);
    assert.match(copyErr, /holds the same token as git.tokenFile/);
    assert.doesNotMatch(copyErr, /aaaaaaaa/);
    // A write token in a folder this user may not enter cannot have been copied or linked by this user: noted, and the
    // run goes on (it is still paused, so it selects nothing). Folder permissions mean nothing on Windows or to root.
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      const locked = join(dir, "locked");
      mkdirSync(locked);
      writeFileSync(join(locked, "github-write-token"), `ghp_${"b".repeat(36)}`);
      const lockedConfig = join(dir, "factory-locked.json");
      writeFileSync(lockedConfig, JSON.stringify({ ...factory, stateFile: join(dir, "published.jsonl"),
        git: { ...factory.git, tokenFile: join(locked, "github-write-token") } }));
      chmodSync(locked, 0o000);
      try {
        const { stderr } = await run(process.execPath, [join(ROOT, "bin/select-skills.mjs"), "--out", join(dir, "locked-run"), "--library", library,
          "--sources", writeSources("locked", { github: { tokenFile: join(dir, "read-token") } }), "--config", lockedConfig]);
        assert.match(stderr, /not reachable \(EACCES\), not compared/);
      } finally {
        chmodSync(locked, 0o700);
      }
    }
  } finally {
    server.close();
  }
});

test("select-skills: repositories other sources name join the library's, after them in rank; a broken source is reported", async () => {
  const pack = (name, description) => ({ licence: "MIT", files: { LICENSE: "MIT License\n", "s/SKILL.md": skill(name, description) } });
  // acme/named: more stars than acme/linked and named by two sources, but no library video links it, so it comes
  // second. acme/aaa: one source only, so the cut drops it although its name sorts first.
  const packs = { "acme/linked": { ...pack("linked-skill", "Plan a weekly delivery round for the van drivers"), stars: 1 },
    "acme/named": { ...pack("named-skill", "Draft a monthly supplier payment calendar from invoices"), stars: 99 },
    "acme/aaa": pack("aaa-skill", "Summarise the weekly stock count of the warehouse") };
  const server = await fakeGitHub(packs);
  const port = server.address().port;
  try {
    const dir = tmp("sf-mentions-");
    const library = join(dir, "library.md");
    writeFileSync(library, record("2000000001", { extra: "https://github.com/acme/linked" }));
    writeFileSync(join(dir, "notes.md"), "Seen in research: https://github.com/acme/aaa and [Named](https://github.com/acme/named).\n");
    writeFileSync(join(dir, "deltas.md"), "Also: https://github.com/acme/named\n");
    const factory = { ...JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8")), pauseFile: join(dir, "PAUSE"), stateFile: join(dir, "published.jsonl") };
    writeFileSync(join(dir, "factory.json"), JSON.stringify(factory));
    const sources = JSON.parse(readFileSync(join(ROOT, "config/sources.json"), "utf8"));
    writeFileSync(join(dir, "sources.json"), JSON.stringify({
      ...sources, library: { ...sources.library, minRecords: 1 },
      github: { ...sources.github, apiBase: `http://127.0.0.1:${port}`, rawBase: `http://127.0.0.1:${port}/raw`, tokenFile: null },
      corpus: { targetRepos: false, localDirs: [] }, stateFile: join(dir, "sources.jsonl"),
      select: { ...sources.select, maxRepos: 2 },
      repoSources: [{ label: "notes", file: join(dir, "notes.md") }, { label: "deltas", file: join(dir, "deltas.md") },
        { label: "broken", file: join(dir, "missing.md") }],
    }));
    const select = (out) => run(process.execPath, [join(ROOT, "bin/select-skills.mjs"), "--out", out, "--library", library,
      "--sources", join(dir, "sources.json"), "--config", join(dir, "factory.json")]);
    const out = join(dir, "run");
    const { stdout, stderr } = await select(out);
    assert.match(stdout, /source notes: 2 repositories from 1 files/);
    assert.match(stderr, /WARNING source broken: 0 repositories from 0 files; not read: missing\.md \(ENOENT/);
    assert.match(stderr, /WARNING repos over select\.maxRepos \(2\): 1 not looked up/);
    const report = JSON.parse(readFileSync(join(out, "select-report.json"), "utf8"));
    assert.deepEqual(report.repoSources.map((s) => [s.label, s.repos, s.files.map((f) => f.name), s.files.some((f) => f.error)]),
      [["notes", 2, ["notes.md"], false], ["deltas", 1, ["deltas.md"], false], ["broken", 0, ["missing.md"], true]]);
    assert.deepEqual(report.repos.map((r) => [r.slug, r.status, r.videos, r.mentions]),
      [["acme/linked", "ok", 1, []], ["acme/named", "ok", 0, ["notes", "deltas"]], ["acme/aaa", "skipped", 0, ["notes"]]]);
    assert.equal(report.repos[2].reason, "over select.maxRepos (2)");
    const staged = JSON.parse(readFileSync(join(out, "report.json"), "utf8")).results;
    assert.deepEqual(staged.map((r) => r.slug), ["linked-skill", "named-skill"]);
    const provenance = (i) => readFileSync(join(out, staged[i].dir, "PROVENANCE.md"), "utf8");
    assert.match(provenance(0), /Library videos linking the repository: 2000000001\n- Other sources naming the repository: none\n/);
    assert.match(provenance(1), /Library videos linking the repository: none\n- Other sources naming the repository: notes, deltas\n/);

    // A skill selected before that never got an outcome (lost) keeps its repository inside the cut, ahead of the rest.
    const blob = gitBlobSha(Buffer.from(packs["acme/aaa"].files["s/SKILL.md"]));
    appendFileSync(join(dir, "sources.jsonl"), `${JSON.stringify({ kind: "candidate", date: "2026-01-01", run: "r0", status: "selected",
      repo: "acme/aaa", path: "s/SKILL.md", blob, commit: "c0", name: "aaa-skill" })}\n`);
    const again = join(dir, "run-2");
    const second = await select(again);
    const report2 = JSON.parse(readFileSync(join(again, "select-report.json"), "utf8"));
    assert.deepEqual(report2.repos.map((r) => [r.slug, r.status]), [["acme/aaa", "ok"], ["acme/linked", "ok"], ["acme/named", "skipped"]]);
    assert.deepEqual(JSON.parse(readFileSync(join(again, "report.json"), "utf8")).results.map((r) => r.slug), ["aaa-skill", "linked-skill"]);
    assert.match(second.stdout, /selected aaa-skill .* again, last time:/);
  } finally {
    server.close();
  }
});

test("select-skills: the Audit orders repositories after retries and before library links, never drops one, adds its better levels (S-14)", async () => {
  const pack = (name, description, stars) => ({ licence: "MIT", stars, files: { LICENSE: "MIT License\n", "s/SKILL.md": skill(name, description) } });
  // acme/plain: most stars, not in the Audit. acme/adopt: "adopt". acme/unfit: "reject" but two videos.
  // acme/pilot: "pilot", in no video: a candidate only because the Audit rates it at candidateAt.
  const packs = { "acme/plain": pack("plain-skill", "Plan a weekly delivery round for the van drivers", 99),
    "acme/adopt": pack("adopt-skill", "Draft a monthly supplier payment calendar from invoices", 1),
    "acme/unfit": pack("unfit-skill", "Summarise the weekly stock count of the warehouse", 50),
    "acme/pilot": pack("pilot-skill", "Check the opening hours of each shop against the rota", 5) };
  const server = await fakeGitHub(packs);
  const port = server.address().port;
  try {
    const dir = tmp("sf-audit-");
    const library = join(dir, "library.md");
    writeFileSync(library, record("2000000001", { extra: "https://github.com/acme/plain" }) + record("2000000002", { extra: "https://github.com/acme/adopt" })
      + record("2000000003", { extra: "https://github.com/acme/unfit" }) + record("2000000004", { extra: "https://github.com/acme/unfit" }));
    const row = (repo, tier) => ({ repo, url: `https://github.com/${repo}`, tier, rank: 1, category: "Agents" });
    writeFileSync(join(dir, "audit.json"), JSON.stringify({ title: "Audit", repos: [row("acme/adopt", "adopt"), row("acme/unfit", "reject"), row("acme/pilot", "pilot")] }));
    writeFileSync(join(dir, "old-audit.json"), JSON.stringify({ repos: [{ repo: "acme/plain", verdict: "adopt" }] }));
    const factory = { ...JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8")), pauseFile: join(dir, "PAUSE"), stateFile: join(dir, "published.jsonl") };
    writeFileSync(join(dir, "factory.json"), JSON.stringify(factory));
    const sources = JSON.parse(readFileSync(join(ROOT, "config/sources.json"), "utf8"));
    const write = (repoSources) => writeFileSync(join(dir, "sources.json"), JSON.stringify({
      // candidateAt 3 (pilot and up) whatever the first-run value in config/sources.json is.
      ...sources, library: { ...sources.library, minRecords: 1 }, select: { ...sources.select, priority: { ...sources.select.priority, candidateAt: 3 } },
      github: { ...sources.github, apiBase: `http://127.0.0.1:${port}`, rawBase: `http://127.0.0.1:${port}/raw`, tokenFile: null },
      corpus: { targetRepos: false, localDirs: [] }, stateFile: join(dir, "sources.jsonl"), repoSources,
    }));
    const select = (out) => run(process.execPath, [join(ROOT, "bin/select-skills.mjs"), "--out", out, "--library", library,
      "--sources", join(dir, "sources.json"), "--config", join(dir, "factory.json")]);
    write([{ label: "audit", file: join(dir, "audit.json"), role: "priority" }, { label: "old", file: join(dir, "old-audit.json"), role: "priority" }]);
    const out = join(dir, "run");
    const { stdout, stderr } = await select(out);
    assert.match(stdout, /source audit \(priority\): 3 repositories ranked from 1 lists, 2 of them candidates from 1 files/);
    assert.match(stderr, /WARNING source old \(priority\): 0 repositories ranked from 0 lists, 0 of them candidates from 1 files; failed: no repos list has a "tier" field/);
    const report = JSON.parse(readFileSync(join(out, "select-report.json"), "utf8"));
    assert.deepEqual(report.repos.map((r) => [r.slug, r.videos, r.mentions, r.audit?.level ?? null]),
      [["acme/adopt", 1, ["audit"], "adopt"], ["acme/pilot", 0, ["audit"], "pilot"], ["acme/plain", 1, [], null], ["acme/unfit", 2, [], "reject"]]);
    const staged = JSON.parse(readFileSync(join(out, "report.json"), "utf8")).results;
    assert.deepEqual(staged.map((r) => r.slug), ["adopt-skill", "pilot-skill", "plain-skill", "unfit-skill"]);
    assert.deepEqual(Object.fromEntries(report.candidates.map((c) => [c.repo, c.audit?.score ?? null])),
      { "acme/plain": null, "acme/adopt": 4, "acme/pilot": 3, "acme/unfit": 0 });

    // The field renamed in every source: all neutral, no Audit candidate, the library's order again (more videos first).
    write([{ label: "old", file: join(dir, "old-audit.json"), role: "priority" }]);
    const again = join(dir, "run-2");
    const second = await select(again);
    assert.match(second.stderr, /WARNING source old \(priority\)/);
    assert.deepEqual(JSON.parse(readFileSync(join(again, "select-report.json"), "utf8")).repos.map((r) => [r.slug, r.audit]),
      [["acme/unfit", null], ["acme/adopt", null], ["acme/plain", null]]);
  } finally {
    server.close();
  }
});
