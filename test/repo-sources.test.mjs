import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { loadRepoSources, loadSources } from "../lib/sources.mjs";
import { zipEntries } from "../lib/zip.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const md5 = (b) => createHash("md5").update(b).digest("hex");

/**
 * A zip archive (CRCs left 0: zipEntries does not check them). Per entry: method 0 stores, 8 deflates, other methods
 * store the bytes under that method number; `size`/`packed` override what the central directory declares.
 */
function zip(entries, { count } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const data = Buffer.from(e.data);
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(data) : data;
    const packed = e.packed ?? body.length;
    const size = e.size ?? data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.flags ?? 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(packed, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(e.flags ?? 0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(packed, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count ?? entries.length, 8);
  end.writeUInt16LE(count ?? entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const ONLY_MD = { match: /^[0-9a-f]{4}\/analysis\.md$/, maxBytes: 1000 };
const names = (r) => r.map((e) => [e.name, e.data.toString()]);

test("zip: stored and deflated entries are read; entries the pattern does not name are skipped unread", () => {
  const buf = zip([
    { name: "abcd/analysis.md", data: "deflated text ".repeat(20) },
    { name: "abcd/analysis.json", data: "{}", method: 12 },
    { name: "ef01/analysis.md", data: "stored text", method: 0 },
  ]);
  assert.deepEqual(names(zipEntries(buf, ONLY_MD)), [["abcd/analysis.md", "deflated text ".repeat(20)], ["ef01/analysis.md", "stored text"]]);
  assert.deepEqual(zipEntries(buf, { match: /nothing/, maxBytes: 1 }), []);
});

test("zip: refuses encrypted, zip64 and unknown compression instead of half reading them", () => {
  assert.throws(() => zipEntries(zip([{ name: "abcd/analysis.md", data: "x", flags: 1 }]), ONLY_MD), /^Error: zip: "abcd\/analysis\.md": encrypted/);
  assert.throws(() => zipEntries(zip([{ name: "abcd/analysis.md", data: "x" }], { count: 0xffff }), ONLY_MD), /zip: zip64 archives/);
  assert.throws(() => zipEntries(zip([{ name: "abcd/analysis.md", data: "x", size: 0xffffffff }]), ONLY_MD), /zip: .*zip64 entries/);
  assert.throws(() => zipEntries(zip([{ name: "abcd/analysis.md", data: "x", method: 12 }]), ONLY_MD), /compression method 12/);
  // Archive text in an error message is reduced to plain characters.
  const odd = zip([{ name: "abcd/\u001b[31m\nx.md", data: "x", flags: 1 }]);
  assert.throws(() => zipEntries(odd, ONLY_MD), (err) => !/[\u001b\n]/.test(err.message) && /encrypted/.test(err.message));
});

test("zip: inflating stops at the byte limit, whatever size the archive declares", () => {
  const big = "0".repeat(1_000_000);
  // A declared size that lies: inflating still stops at maxBytes.
  assert.throws(() => zipEntries(zip([{ name: "abcd/analysis.md", data: big, size: 10 }]), ONLY_MD), /zip: more than 1000 bytes inflated/);
  // An honest declared size over the limit fails before inflating; so does the total over several entries.
  assert.throws(() => zipEntries(zip([{ name: "abcd/analysis.md", data: big }]), ONLY_MD), /zip: more than 1000 bytes inflated/);
  const two = zip([{ name: "abcd/analysis.md", data: "a".repeat(600) }, { name: "ef01/analysis.md", data: "b".repeat(600) }]);
  assert.throws(() => zipEntries(two, ONLY_MD), /zip: more than 1000 bytes inflated/);
  assert.throws(() => zipEntries(zip([{ name: "abcd/analysis.md", data: "0123456789", method: 0, size: 5 }]), ONLY_MD),
    /10 bytes, the central directory says 5/);
});

test("zip: truncated, shifted or corrupted bytes fail with a zip error, never read outside the buffer", () => {
  const buf = zip([{ name: "abcd/analysis.md", data: "some analysis text ".repeat(5) }, { name: "ef01/analysis.md", data: "more", method: 0 }]);
  assert.throws(() => zipEntries(Buffer.from("not a zip at all"), ONLY_MD), /zip: no end of central directory/);
  for (let k = 1; k < buf.length; k++) {
    assert.throws(() => zipEntries(buf.subarray(0, k), ONLY_MD), /^Error: zip: /, `first ${k} bytes`);
    assert.throws(() => zipEntries(buf.subarray(k), ONLY_MD), /^Error: zip: /, `without the first ${k} bytes`);
  }
  // A changed byte either still reads (a name, a CRC) or fails as a zip error.
  for (let k = 0; k < buf.length; k++) {
    const bad = Buffer.from(buf);
    bad[k] ^= 0xff;
    try {
      zipEntries(bad, ONLY_MD);
    } catch (err) {
      assert.match(String(err), /^Error: zip: /, `byte ${k} changed`);
    }
  }
});

// ---------- Drive folder sources ----------

const FOLDER = "folder-id-0001";
const DENIED = "folder-id-0002";
const ENDLESS = "folder-id-0003";

function fakeDrive(contents) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyFile = join(tmp("sf-reposrc-"), "sa.json");
  writeFileSync(keyFile, JSON.stringify({ type: "service_account", client_email: "sa@p.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: "https://oauth2.googleapis.com/token" }));
  const meta = (id, name, createdTime, body, over = {}) => ({ id, name, createdTime, size: String(body.length), md5Checksum: md5(body), ...over });
  const pages = [
    [meta("file-old-0001", "notes-20261101.md", "2026-11-01T00:00:00Z", contents.oldNotes),
      meta("file-new-0001", "notes-20261120.md", "2026-11-20T00:00:00Z", contents.notes),
      meta("file-readme01", "READ ME.md", "2026-11-21T00:00:00Z", contents.readme)],
    [meta("file-zip-0001", "delta-a.zip", "2026-11-22T00:00:00Z", contents.zip),
      // Saved again while being read: the bytes do not match the listed checksum.
      meta("file-zip-0002", "delta-b.zip", "2026-11-23T00:00:00Z", contents.zip, { md5Checksum: "0".repeat(32) })],
  ];
  const bodies = new Map([["file-old-0001", contents.oldNotes], ["file-new-0001", contents.notes], ["file-readme01", contents.readme],
    ["file-zip-0001", contents.zip], ["file-zip-0002", contents.zip]]);
  const calls = { token: 0, list: [], media: [] };
  const fetchFn = async (url, init = {}) => {
    if (url === "https://oauth2.googleapis.com/token") {
      calls.token++;
      return Response.json({ access_token: "tok-secret-456" });
    }
    if (init.headers?.authorization !== "Bearer tok-secret-456") return new Response("{}", { status: 401 });
    const u = new URL(url);
    if (u.pathname === "/drive/v3/files") {
      const p = u.searchParams;
      const folder = /^'([\w-]+)' in parents and trashed = false$/.exec(p.get("q") ?? "")?.[1];
      calls.list.push([folder, p.get("pageToken")]);
      const flags = p.get("supportsAllDrives") === "true" && p.get("includeItemsFromAllDrives") === "true" && p.get("pageSize") === "1000"
        && /^nextPageToken,files\(.*\bcreatedTime\b.*\)$/.test(p.get("fields") ?? "");
      if (!folder || !flags) return Response.json({ error: { message: "bad list request" } }, { status: 400 });
      if (folder === DENIED) return Response.json({ error: { message: "The caller does not have permission" } }, { status: 403 });
      if (folder === ENDLESS) return Response.json({ files: [], nextPageToken: "more" });
      return Response.json(p.get("pageToken") === "page-2" ? { files: pages[1] } : { files: pages[0], nextPageToken: "page-2" });
    }
    const id = /^\/drive\/v3\/files\/([\w-]+)$/.exec(u.pathname)?.[1];
    if (id && bodies.has(id) && u.searchParams.get("alt") === "media" && u.searchParams.get("supportsAllDrives") === "true") {
      calls.media.push(id);
      return new Response(bodies.get(id));
    }
    return new Response("{}", { status: 404 });
  };
  return { keyFile, fetchFn, calls };
}

test("repo sources: one token, folder listed once over pages, newest files read, zips unpacked, failures kept per file and per source", async () => {
  const zipped = zip([{ name: "abcd/analysis.md", data: "Built on https://github.com/acme/two and github.com/acme/three" },
    { name: "abcd/analysis.json", data: "{\"url\": \"https://github.com/acme/ignored\"}" }]);
  const d = fakeDrive({ oldNotes: Buffer.from("https://github.com/acme/old"), notes: Buffer.from("[One](https://github.com/acme/one) https\\://github\\.com/acme/two"),
    readme: Buffer.from("https://github.com/acme/readme"), zip: zipped });
  const sources = {
    drive: { keyFile: d.keyFile, scope: "scope-x", maxBytes: 100_000, timeoutMs: 5000 },
    select: { maxRepos: 600 },
    repoSources: [
      { label: "notes", folderId: FOLDER, name: "^notes-\\d{8}\\.md$", files: 1 },
      { label: "deltas", folderId: FOLDER, name: "^delta-[a-z]\\.zip$", files: 5, unzip: "^[0-9a-f]{4}/analysis\\.md$" },
      { label: "denied", folderId: DENIED, name: ".", files: 1 },
      { label: "endless", folderId: ENDLESS, name: ".", files: 1 },
      { label: "none", folderId: FOLDER, name: "^nothing$", files: 1 },
      { label: "denied-again", folderId: DENIED, name: "^x$", files: 1 },
    ],
  };
  const { mentions, report } = await loadRepoSources(sources, { fetchFn: d.fetchFn });
  assert.equal(d.calls.token, 1, "one token for every source");
  assert.deepEqual(d.calls.list.filter(([f]) => f === FOLDER), [[FOLDER, null], [FOLDER, "page-2"]], "the folder is listed once, both pages");
  assert.equal(d.calls.list.filter(([f]) => f === DENIED).length, 1, "a listing that failed is not asked for again");
  assert.equal(d.calls.list.filter(([f]) => f === ENDLESS).length, 10);
  assert.deepEqual(d.calls.media, ["file-new-0001", "file-zip-0002", "file-zip-0001"], "newest first, only the newest notes file");
  assert.deepEqual(Object.fromEntries(mentions), { "acme/one": ["notes"], "acme/two": ["notes", "deltas"], "acme/three": ["deltas"] });

  const [notes, deltas, denied, endless, none, deniedAgain] = report;
  assert.deepEqual([notes.matched, notes.repos, notes.warning, notes.files.map((f) => [f.name, f.repos])],
    [2, 2, "2 files match, only the newest 1 read", [["notes-20261120.md", 2]]]);
  assert.equal(notes.files[0].md5, md5(Buffer.from("[One](https://github.com/acme/one) https\\://github\\.com/acme/two")));
  assert.deepEqual([deltas.matched, deltas.repos, deltas.warning], [2, 2, undefined]);
  assert.match(deltas.files[0].error, /checksum/);
  assert.equal(deltas.files[1].repos, 2);
  assert.match(denied.error, /^drive list: HTTP 403 The caller does not have permission$/);
  assert.match(endless.error, /more than 10000 files/);
  assert.deepEqual([none.matched, none.error, none.files], [0, "no file in the folder matches", []]);
  assert.equal(deniedAgain.error, denied.error);
  assert.doesNotMatch(JSON.stringify(report), /tok-secret/);
});

test("repo sources: a source keeps at most select.maxRepos repositories; a zip without a matching entry is a file not read", async () => {
  const dir = tmp("sf-reposrc-local-");
  writeFileSync(join(dir, "many.md"), "https://github.com/acme/r1 https://github.com/acme/r2 https://github.com/acme/r3 https://github.com/acme/r1\n");
  writeFileSync(join(dir, "other.md"), "https://github.com/acme/r3 https://github.com/acme/r1\n");
  writeFileSync(join(dir, "empty.zip"), zip([{ name: "abcd/analysis.json", data: "https://github.com/acme/r9" }]));
  const { mentions, report } = await loadRepoSources({
    drive: { keyFile: "/nonexistent", maxBytes: 100_000 }, select: { maxRepos: 2 },
    repoSources: [{ label: "many", file: join(dir, "many.md") }, { label: "other", file: join(dir, "other.md") },
      { label: "zip", file: join(dir, "empty.zip"), unzip: "^[0-9a-f]{4}/analysis\\.md$" }],
  });
  assert.deepEqual(Object.fromEntries(mentions), { "acme/r1": ["many", "other"], "acme/r2": ["many"], "acme/r3": ["other"] });
  assert.deepEqual(report.map((s) => [s.label, s.repos, s.truncated ?? false, s.files.map((f) => f.error ?? f.repos)]),
    [["many", 2, true, [3]], ["other", 2, false, [2]], ["zip", 0, false, ["no entry matches unzip"]]]);
});

test("repo sources: without any source nothing is read and no token is asked for", async () => {
  let called = 0;
  const r = await loadRepoSources({ drive: { keyFile: "/nonexistent", maxBytes: 1 }, repoSources: [] }, { fetchFn: async () => called++ });
  assert.deepEqual([r.mentions.size, r.report, called], [0, [], 0]);
});

test("repo sources: the config is checked before anything is read", () => {
  const real = JSON.parse(readFileSync(join(ROOT, "config/sources.json"), "utf8"));
  const dir = tmp("sf-reposrc-config-");
  const check = (over) => {
    const file = join(dir, "sources.json");
    writeFileSync(file, JSON.stringify({ ...real, ...over }));
    return () => loadSources(file);
  };
  const one = (r) => ({ repoSources: [{ label: "notes", folderId: FOLDER, name: "^n$", files: 1, ...r }] });
  assert.deepEqual(check({})().repoSources, [], "the shipped list is empty: the research files are gone from the folder (docs/workflow.md)");
  assert.doesNotThrow(check({ repoSources: undefined }));
  assert.throws(check({ repoSources: {} }), /repoSources must be a list/);
  assert.throws(check(one({ extra: 1 })), /only label, folderId/);
  assert.throws(check(one({ label: "Not OK" })), /label/);
  assert.throws(check(one({ label: 7 })), /label/);
  assert.throws(check({ repoSources: [{ label: "a", file: "x" }, { label: "a", file: "y" }] }), /repoSources\[1\]\.label/);
  assert.throws(check(one({ file: "x" })), /one of folderId, file or github/);
  assert.throws(check(one({ ref: "main" })), /ref and path only with github/);
  // The Audit's file in a repository: owner/repo, a path inside it, an optional ref.
  const gh = (r) => ({ repoSources: [{ label: "audit", github: "acme/audit", path: "data/audit.json", role: "priority", ...r }] });
  assert.doesNotThrow(check(gh({})));
  assert.doesNotThrow(check(gh({ ref: "codex/github-skill-audit" })));
  for (const bad of [{ github: "acme" }, { github: "acme/a/b" }, { path: "../x.json" }, { path: "/etc/x" }, { path: "a/./b" }, { path: undefined },
    { ref: "a..b" }, { ref: "/x" }, { ref: 7 }, { name: "^a$" }, { files: 1 }, { file: "x" }]) {
    assert.throws(check(gh(bad)), /repoSources\[0\]/, JSON.stringify(bad));
  }
  assert.throws(check({ repoSources: [{ label: "a", file: "x", files: 2 }] }), /without name and files/);
  assert.throws(check(one({ folderId: "abc' or name contains '" })), /folderId, name/);
  assert.throws(check(one({ name: "(" })), /folderId, name/);
  assert.throws(check(one({ files: 0 })), /folderId, name/);
  assert.throws(check(one({ unzip: "[" })), /unzip/);
  const { maxRepos, ...select } = real.select;
  assert.ok(maxRepos > 0);
  assert.throws(check({ select }), /sources: select$/);
  // Audit ranks: a priority source needs select.priority; levels are scores 0..100.
  assert.doesNotThrow(check(one({ role: "priority" })));
  assert.doesNotThrow(check(one({ role: "mentions" })));
  assert.throws(check(one({ role: "audit" })), /role: mentions/);
  const { priority, ...plain } = real.select;
  assert.throws(check({ select: plain, ...one({ role: "priority" }) }), /needs select\.priority/);
  assert.doesNotThrow(check({ select: plain }));
  assert.doesNotThrow(check({ select: { ...real.select, priority: { ...priority, candidateAt: 0 } } }));
  for (const bad of [{ column: "" }, { unknown: -1 }, { levels: {} }, { levels: { adopt: 4.5 } }, { levels: { " ": 1 } }, { unknown: 101 },
    { candidateAt: -1 }, { candidateAt: 101 }, { candidateAt: "3" }]) {
    assert.throws(check({ select: { ...real.select, priority: { ...priority, ...bad } } }), /select\.priority/, JSON.stringify(bad));
  }
});

test("repo sources: a priority source ranks the repositories of its list; its better levels are candidates with candidateAt", async () => {
  const dir = tmp("sf-reposrc-audit-");
  const priority = { column: "tier", levels: { adopt: 4, pilot: 3, watch: 2, unknown: 1, reject: 0 }, unknown: 1 };
  writeFileSync(join(dir, "audit.json"), JSON.stringify({ title: "Audit", repos: [
    { repo: "acme/one", url: "https://github.com/acme/one", tier: "Adopt" },
    { repo: "acme/two", url: "https://github.com/acme/two", tier: "pilot" },
    { repo: "acme/one", url: "https://github.com/acme/one", tier: "reject" }, // a second row: the better level stays
    { repo: "acme/four", url: "https://example.com/acme-four", tier: "soon" }, // no GitHub url: the bare repo field
    { repo: "Some project without a repository", tier: "adopt" },
    { repo: "acme/five", url: "https://github.com/acme/five/tree/main/skills", tier: "watch" },
    { repo: "acme/six", url: "https://github.com/acme/six" }, // no tier: unknown
    "not a row",
  ] }));
  writeFileSync(join(dir, "renamed.json"), JSON.stringify({ repos: [{ repo: "acme/one", verdict: "adopt" }] }));
  writeFileSync(join(dir, "broken.json"), "| Repo | tier |\n|---|---|\n| acme/one | adopt |\n");
  const load = (select) => loadRepoSources({
    drive: { keyFile: "/nonexistent", maxBytes: 100_000 }, select,
    repoSources: [{ label: "audit", file: join(dir, "audit.json"), role: "priority" },
      { label: "renamed", file: join(dir, "renamed.json"), role: "priority" },
      { label: "broken", file: join(dir, "broken.json"), role: "priority" }],
  });
  const { mentions, audit, report } = await load({ maxRepos: 600, priority });
  assert.equal(mentions.size, 0, "without candidateAt the Audit only ranks");
  assert.deepEqual(Object.fromEntries(audit), {
    "acme/one": { level: "adopt", score: 4, source: "audit" },
    "acme/two": { level: "pilot", score: 3, source: "audit" },
    "acme/four": { level: "soon", score: 1, source: "audit" },
    "acme/five": { level: "watch", score: 2, source: "audit" },
    "acme/six": { level: "(empty)", score: 1, source: "audit" },
  });
  const [main, renamed, broken] = report;
  assert.deepEqual([main.role, main.lists, main.repos, main.unknownLevels, main.candidates, main.error], ["priority", 1, 5, ["soon"], undefined, undefined]);
  assert.deepEqual([renamed.lists, renamed.repos, renamed.error], [0, 0, 'no repos list has a "tier" field']);
  assert.deepEqual([broken.repos, broken.files[0].error, broken.error], [0, "not JSON", undefined], "a file that is not JSON is a file not read");

  // candidateAt 3: adopt and pilot join the candidates under the source's label, best first, cut at maxRepos.
  const wide = await load({ maxRepos: 600, priority: { ...priority, candidateAt: 3 } });
  assert.deepEqual(Object.fromEntries(wide.mentions), { "acme/one": ["audit"], "acme/two": ["audit"] });
  assert.deepEqual([wide.report[0].candidates, wide.report[0].truncated], [2, undefined]);
  const cut = await load({ maxRepos: 1, priority: { ...priority, candidateAt: 2 } });
  assert.deepEqual([[...cut.mentions.keys()], cut.report[0].candidates, cut.report[0].truncated], [["acme/one"], 1, true]);
  assert.equal(cut.audit.size, 5, "the cap cuts candidates, not ranks");
});

test("repo sources: a github source reads one file through the contents API, the read token only there", async () => {
  const calls = [];
  const body = JSON.stringify({ repos: [{ repo: "acme/one", url: "https://github.com/acme/one", tier: "adopt" }] });
  const fetchFn = async (url, init) => {
    calls.push({ url, headers: init.headers });
    if (url.includes("/missing")) return new Response("{}", { status: 404 });
    if (url.includes("/huge")) return new Response("x".repeat(200), { status: 200 });
    return new Response(body, { status: 200 });
  };
  const sources = (path, ref) => ({
    drive: { keyFile: "/nonexistent", maxBytes: 100 }, github: { apiBase: "https://api.example.test", timeoutMs: 5000 },
    select: { maxRepos: 600, priority: { column: "tier", levels: { adopt: 4 }, unknown: 1, candidateAt: 4 } },
    repoSources: [{ label: "audit", github: "Org/audit-repo", path, ...(ref ? { ref } : {}), role: "priority" }],
  });
  const token = "ghs_" + "a".repeat(36);
  const ok = await loadRepoSources(sources("data/audit file.json", "codex/github-skill-audit"), { fetchFn, token });
  assert.equal(calls[0].url, "https://api.example.test/repos/Org/audit-repo/contents/data/audit%20file.json?ref=codex%2Fgithub-skill-audit");
  assert.deepEqual([calls[0].headers.accept, calls[0].headers.authorization], ["application/vnd.github.raw", `Bearer ${token}`]);
  assert.deepEqual([ok.report[0].files[0].name, ok.report[0].files[0].size, ok.report[0].repos, ok.report[0].candidates],
    ["Org/audit-repo/data/audit file.json@codex/github-skill-audit", Buffer.byteLength(body), 1, 1]);
  assert.deepEqual(Object.fromEntries(ok.mentions), { "acme/one": ["audit"] });

  const anon = await loadRepoSources(sources("missing.json"), { fetchFn });
  assert.equal(calls[1].url, "https://api.example.test/repos/Org/audit-repo/contents/missing.json");
  assert.equal(calls[1].headers.authorization, undefined, "no token, no header");
  assert.equal(anon.report[0].files[0].error, "GitHub 404 (not there, or private: no read token)");
  assert.equal(anon.audit.size, 0);
  const seen = await loadRepoSources(sources("missing.json"), { fetchFn, token });
  assert.match(seen.report[0].files[0].error, /read token cannot see the repository/);
  const huge = await loadRepoSources(sources("huge.json"), { fetchFn, token });
  assert.equal(huge.report[0].files[0].error, "file is 200 bytes, limit 100");
});
