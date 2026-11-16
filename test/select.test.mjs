// Loop A selection (Drive library -> GitHub SKILL.md -> layers 1/3 -> duplicates -> caps) without Google, GitHub or
// OpenClaw: Drive is a fake fetch, GitHub a local HTTP server, keys are generated per run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, createVerify, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { readDriveFile } from "../lib/drive.mjs";
import { parseLibrary, reposByVideo, seconds, unescapeMarkdown } from "../lib/links.mjs";
import { gitBlobSha, licenceGate, mapLimit, readBlob, skillFiles } from "../lib/upstream.mjs";
import { findDuplicates, normName, skillsInDir } from "../lib/dedup.mjs";
import { loadRejected } from "../lib/checks.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const DAY = 86_400_000;
const skill = (name, description, body = "# Steps\n\nRead the brief, then write a short plan.\n") => `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;

// ---------- Drive ----------

function driveFixture({ content = "library text", md5 = undefined, size = undefined, status = 200 } = {}) {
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
      md5Checksum: md5 ?? createHash("md5").update(content).digest("hex") });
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
    "skills/f/SKILL.md": "f", "skills/g h/SKILL.md": "g", "LICENSE": "MIT root text" };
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
    ["skills/d/SKILL.md", false, 0, false, true], // a symlink
  ]);
  assert.equal(listing.licenceFile.path, "LICENSE");
  assert.equal((await readBlob(gh, info, commit, listing.licenceFile)).toString(), "MIT root text");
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

test("select-skills: licence, standalone, layer 3, duplicates, caps, then --record skips what was selected", async () => {
  const pack = {
    licence: "MIT", stars: 5,
    files: {
      LICENSE: "MIT License\n\nCopyright (c) 2025 Acme Inc.\n",
      "skills/seo-check/SKILL.md": skill("seo-check", "Check a landing page for search ranking problems and list fixes"),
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
  const pack2 = { licence: "Apache-2.0", files: { "seo/SKILL.md": skill("seo-check", "Check a landing page for search ranking problems and list the fixes") } };
  const server = await fakeGitHub({ "acme/pack": pack, "acme/pack2": pack2, "acme/nolicence": { licence: null },
    "acme/forked": { licence: "MIT", parent: "alessandroz/lazagne", files: { "s/SKILL.md": skill("forked-skill", "Same code as a rejected repository") } } });
  const port = server.address().port;
  try {
    const dir = tmp("sf-select-");
    const local = join(dir, "local");
    mkdirSync(join(local, "local-helper"), { recursive: true });
    writeFileSync(join(local, "local-helper", "SKILL.md"), skill("local-helper", "Helps with local things"));
    const library = join(dir, "library.md");
    writeFileSync(library, [
      record("1000000001", { extra: "https://github.com/acme/pack and https://github.com/alessandroz/lazagne" }),
      record("1000000002", { extra: "https://github.com/acme/pack https://github.com/acme/nolicence" }),
      record("1000000003", { extra: "https://github.com/acme/pack2 https://github.com/acme/forked" }),
      record("1000000004", { duration: "00:00:30" }),
    ].join("\n"));
    const factory = JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8"));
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
        select: { perTarget: 1, unrouted: 4, perSourceRepo: 3, maxPerRun: 20 }, ...over,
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
    });
    assert.match(report.candidates.find((c) => c.repo === "acme/pack2").reason, /same name as candidate acme\/pack\/skills\/seo-check/);

    // What factory.mjs reads: report.json with staged entries pointing at SKILL.md + PROVENANCE.md.
    const staged = JSON.parse(readFileSync(join(out1, "report.json"), "utf8")).results;
    assert.deepEqual(staged.map((r) => [r.slug, r.status, r.target]),
      [["seo-check", "staged", null], ["meta-tags-review", "staged", null], ["tiktok-live-plan", "staged", "tiktok"]]);
    assert.ok(staged[0].dir.startsWith("unrouted/skills/"));
    const provenance = readFileSync(join(out1, staged[2].dir, "PROVENANCE.md"), "utf8");
    assert.match(provenance, /## Upstream/);
    assert.match(provenance, new RegExp(staged[2].upstream.commit));
    assert.match(provenance, new RegExp(`Licence file: \`LICENSE\` blob \`${gitBlobSha(Buffer.from(pack.files.LICENSE))}\``));
    assert.doesNotMatch(provenance, /Copyright|Acme Inc/, "licence text from the repository is never quoted");
    assert.ok(existsSync(join(out1, staged[0].dir, "SKILL.md")));
    assert.equal(existsSync(stateFile), false);

    await select(join(dir, "run-2"), "--record");
    assert.equal(readFileSync(stateFile, "utf8").trim().split("\n").length, 3);
    await select(join(dir, "run-3"));
    const third = JSON.parse(readFileSync(join(dir, "run-3", "select-report.json"), "utf8"));
    const after = Object.fromEntries(third.candidates.map((c) => [`${c.repo}/${c.path}`, c.status]));
    assert.equal(after["acme/pack/skills/seo-check/SKILL.md"], "skipped-selected-before");
    assert.equal(after["acme/pack/skills/tiktok-shop-reply/SKILL.md"], "selected");
    assert.match(third.candidates.find((c) => c.repo === "acme/pack2").reason, /same name as selected/);
    // Recorded today but not released yet: still on its way to the factory, so it uses up today's room.
    assert.deepEqual([third.pendingToday, third.room], [3, 17]);

    // Room 2 (18 released today), perSourceRepo 2: departments take turns, so the second unrouted skill of the
    // same repository cannot use up the repository's quota before TikTok gets one.
    const today = new Date().toISOString().slice(0, 10);
    const busyConfig = join(dir, "factory-busy.json");
    writeFileSync(join(dir, "published-busy.jsonl"), Array.from({ length: 18 }, (_, i) => JSON.stringify({ date: today, slug: `old-${i}` })).join("\n"));
    writeFileSync(busyConfig, JSON.stringify({ ...factory, stateFile: join(dir, "published-busy.jsonl") }));
    const turns = writeSources("turns", { stateFile: join(dir, "state", "turns.jsonl"), select: { perTarget: 3, unrouted: 4, perSourceRepo: 2, maxPerRun: 20 } });
    await run(process.execPath, [join(ROOT, "bin/select-skills.mjs"), "--out", join(dir, "run-4"), "--library", library, "--sources", turns, "--config", busyConfig]);
    const fourth = JSON.parse(readFileSync(join(dir, "run-4", "select-report.json"), "utf8"));
    assert.equal(fourth.limit, 2);
    assert.deepEqual(fourth.candidates.filter((c) => c.status === "selected").map((c) => c.slug), ["seo-check", "tiktok-live-plan"]);

    // The token is checked before use and never printed; the write token is refused outright.
    const badToken = join(dir, "bad-token");
    writeFileSync(badToken, "ghp_looks_wrong because\nit has two lines");
    const withToken = (name, tokenFile) => run(process.execPath, [join(ROOT, "bin/select-skills.mjs"), "--out", join(dir, name), "--library", library,
      "--sources", writeSources(name, { github: { tokenFile } }), "--config", configFile]).then(() => assert.fail("should stop"), (e) => e.stderr);
    const badErr = await withToken("bad", badToken);
    assert.match(badErr, /does not look like a GitHub token \(value not shown\)/);
    assert.doesNotMatch(badErr, /looks_wrong|two lines/);
    writeFileSync(join(dir, "github-write-token"), `ghp_${"a".repeat(36)}`);
    assert.match(await withToken("write", join(dir, "github-write-token")), /must be the read-only token/);
  } finally {
    server.close();
  }
});
