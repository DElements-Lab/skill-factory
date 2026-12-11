// The source list of draft-skills (lib/adapters/, lib/knowledge.mjs): config checks, each adapter on a fake server, and
// what the list promises: another source is one more entry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSources, readSources, sourceLines } from "../lib/adapters/index.mjs";
import { driveSession } from "../lib/drive.mjs";
import { knowledgePages, knowledgeRecords, plainName, wrapLine } from "../lib/knowledge.mjs";
import { docSection } from "../lib/provenance.mjs";
import { DOC_RE, projectKey } from "../lib/state.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shipped = JSON.parse(readFileSync(join(ROOT, "config/sources.json"), "utf8")).sources;
const factory = JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8"));
const FRIDAY = Date.parse("2026-12-11T18:00:00Z");
const md5 = (s) => createHash("md5").update(s).digest("hex");
const ctx = (over = {}) => ({ keys: new Map(), now: FRIDAY, departments: Object.keys(factory.targets), targets: factory.targets, ...over });

// ---------- vercel-audit ----------

const AUDIT = { published: "30/11/2026", repos: [
  { repo: "acme/second", url: "https://github.com/acme/second", tier: "pilot", rank: 2, category: "design_ui_ux" },
  { repo: "acme/first", url: "https://github.com/acme/first", tier: "adopt", rank: 9, category: "security" },
  { repo: "acme/odd", url: "https://github.com/acme/odd", tier: "pilot", rank: 3, category: "games" },
  { repo: "acme/watch", url: "https://github.com/acme/watch", tier: "watch", rank: 1, category: "security" },
] };
const page = (packet) => `<!doctype html><script>var x = 1;</script><script type="application/json" id="audit-data">${JSON.stringify(packet)}</script></html>`;
const auditEntry = (over = {}) => ({ id: "audit", type: "vercel-audit", url: "https://audit.example/", schedule: "every-run", tiers: ["adopt", "pilot"], maxAgeDays: 10,
  maxBytes: 100_000, departments: [{ match: "^security$", to: ["it"] }, { match: "^design", to: ["content", "production"] }], ...over });

test("vercel-audit: the packet inside the page, tiers best first, categories mapped, an old Audit said", async () => {
  const asked = [];
  const fetchFn = async (url, init) => {
    asked.push([url, init.redirect]);
    return new Response(page(AUDIT));
  };
  const { candidates, report: [r] } = await readSources(checkSources([auditEntry()]), ctx({ fetchFn }));
  assert.deepEqual(asked, [["https://audit.example/", "error"]]);
  assert.deepEqual(candidates.map((c) => [c.kind, c.slug, c.departments]), [["project", "acme/first", ["it"]], ["project", "acme/second", ["content", "production"]]]);
  assert.deepEqual([r.status, r.listed, r.candidates, r.open, r.unmapped], ["read", 4, 2, 2, 1]);
  assert.deepEqual(r.warnings, ["Audit is 11 days old (published 2026-11-30), older than 10"]);
});

test("vercel-audit: a page without the block, an HTTP error or a page too big is an error of that source only", async () => {
  const replies = { "https://a.example/": new Response("<html>redesigned</html>"), "https://b.example/": new Response("", { status: 503 }),
    "https://c.example/": new Response(page(AUDIT).padEnd(3000)), "https://d.example/": new Response(page(AUDIT)) };
  const list = checkSources(["a", "b", "c", "d"].map((id) => auditEntry({ id, url: `https://${id}.example/`, maxBytes: id === "c" ? 2000 : 100_000 })));
  const { candidates, report } = await readSources(list, ctx({ fetchFn: async (u) => replies[u] }));
  assert.deepEqual(report.map((r) => [r.id, r.status]), [["a", "error"], ["b", "error"], ["c", "error"], ["d", "read"]]);
  assert.match(report[0].error, /no <script id="audit-data"> block/);
  assert.match(report[1].error, /HTTP 503/);
  assert.match(report[2].error, /more than 2000 bytes/);
  assert.equal(candidates.length, 2);
  assert.match(sourceLines(report).join("\n"), /WARNING source a \(vercel-audit\): not read: .*\nWARNING source b .*\nWARNING source c .*\nsource d \(vercel-audit\): 2 candidates, 2 open/);
});

// ---------- drive-knowledge ----------

const crawl = (pages) => pages.map(({ title, url, body }) => [`# ${title}`, "", "##### Published sitemap metadata", "", "~~~json", "{", `  "url": "${url}",`, "  \"depth\": 1", "}", "~~~", "",
  "##### Page metadata", "", "~~~json", "{", "  \"status\": \"analyzed\"", "}", "~~~", "", "##### Page content", "", body, ""].join("\n")).join("\n");
const body = (n) => `# Inner heading ${n}\n\n${`Open the order list and check each return package number ${n} against the note. `.repeat(8)}`;
const FILES = {
  "file-shopee-01": ["SHOPEE KNOWLEDGE.md", crawl([
    { title: "Home", url: "https://help.example/", body: body(1) },
    { title: "Cách đóng gói đơn hàng hoàn trả", url: "https://help.example/pack", body: body(2) },
    { title: "Empty", url: "https://help.example/empty", body: "(no content)" },
  ])],
  "file-premiere1": ["Adobe Premiere - Skill Knowledge.md", ["# Premiere | Skill — Knowledge Base", "", "## Table of contents", "| 1 | x |", "",
    "## Source 1: J cut and L cut", "", "### J cut and L cut", "", "- Source: https://video.example/1", "- Channel: Tutorials", "", "#### Transcript",
    "đầu tiên chúng ta kéo phần tiếng ra trước phần hình ".repeat(40).trim(), "", "---", "", "## Source 2: Color", "", "- Source: https://video.example/2", "", "#### Transcript",
    "balance the white point of the clip before the look ".repeat(40).trim()].join("\n")],
  "file-huge-0001": ["CANVA KNOWLEDGE.md", crawl(Array.from({ length: 40 }, (_, i) => ({ title: `Page ${i}`, url: `https://canva.example/${i}`, body: body(i) })))],
  "file-brand-001": ["CELLPHONES KNOWLEDGE.md", "never read"],
  "file-zst-00001": ["SHOPEE KNOWLEDGE.md.zst", "packed"],
};
const FOLDER = "folder-knowledge-1";

function fakeDrive(files = FILES) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyFile = join(mkdtempSync(join(tmpdir(), "sf-adapters-")), "sa.json");
  writeFileSync(keyFile, JSON.stringify({ type: "service_account", client_email: "sa@p.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
  const media = [];
  const listing = Object.entries(files).map(([id, [name, text]]) => ({ id, name, size: String(Buffer.byteLength(text)), md5Checksum: md5(text) }));
  const fetchFn = async (url, init = {}) => {
    if (url.startsWith("https://oauth2.googleapis.com/")) return Response.json({ access_token: "tok" });
    const u = new URL(url);
    if (u.pathname.endsWith("/files")) return Response.json({ files: [...listing, { id: "a-folder-0001", name: "Old KNOWLEDGE.md" }] });
    const id = u.pathname.split("/").pop();
    const range = /^bytes=0-(\d+)$/.exec(init.headers.range ?? "")?.[1];
    media.push([files[id][0], range ? Number(range) + 1 : null]);
    const bytes = Buffer.from(files[id][1]);
    return range ? new Response(bytes.subarray(0, Number(range) + 1), { status: 206 }) : new Response(bytes);
  };
  let session = null;
  return { media, drive: () => (session ??= driveSession({ keyFile, scope: "s", timeoutMs: 5000, fetchFn })) };
}
const driveEntry = (over = {}) => ({ id: "kb", type: "drive-knowledge", folderId: FOLDER, files: "knowledge\\.md$", schedule: "every-run", headBytes: 8000, maxChars: 4000, minChars: 200,
  prefer: "cách|how to", departments: [{ match: "^shopee", to: ["shopee"] }, { match: "^adobe", to: ["production"] }, { match: "^canva", to: ["content"] }], ...over });

test("drive-knowledge: mapped files only, the head of a big one by Range, pages cut into parts, how-to pages first", async () => {
  const d = fakeDrive();
  const { candidates, report: [r] } = await readSources(checkSources([driveEntry()]), ctx({ drive: d.drive }));
  assert.equal(r.error, null);
  assert.deepEqual(d.media.sort(), [["Adobe Premiere - Skill Knowledge.md", null], ["CANVA KNOWLEDGE.md", 8000], ["SHOPEE KNOWLEDGE.md", null]]);
  assert.deepEqual([r.listed, r.unmapped], [3, 1]);
  assert.match(r.info, /^3 files read \(1 only their first 8 kB\), \d+ pages, 2 other entries skipped$/);
  assert.equal(candidates[0].record.page.title, "Cách đóng gói đơn hàng hoàn trả");
  assert.deepEqual([candidates[0].record.target, candidates[0].record.knowledge], ["shopee", "SHOPEE KNOWLEDGE.md"]);
  assert.deepEqual([r.departments.shopee, r.departments.production], [2, 2], "a page without text gives no candidate");
  assert.ok(r.departments.content > 0 && r.departments.content < 40, "the pages of the first 8 kB, the cut one left out");
  assert.ok(candidates.every((c) => DOC_RE.test(c.record.doc) && c.key === `doc|${c.record.doc}`));
  assert.ok(candidates.every((c) => c.record.transcript.every((l) => l.text.length <= 300)), "a step can point at a line");
  const text = docSection(candidates[0].record, { steps: [{ at: "00:00:02" }] }, { run: "20261211000000", agent: "skill_drafter" });
  assert.match(text, /from company knowledge file `SHOPEE KNOWLEDGE\.md` on Drive, page `https:\/\/help\.example\/pack`, part 1/);
  // A page decided before is counted, not drafted again, also after a new crawl moved it in the file.
  const keys = new Map([[candidates[0].key, { closed: true, inFlight: false }], [candidates[1].key, { closed: false, inFlight: true }]]);
  const moved = { ...FILES, "file-shopee-01": ["SHOPEE KNOWLEDGE.md", crawl([{ title: "Cách đóng gói (2027)", url: "https://help.example/pack", body: body(2) }])] };
  const again = await readSources([driveEntry()], ctx({ drive: fakeDrive(moved).drive, keys }));
  assert.equal(again.report[0].closed, 1);
  assert.ok(!again.candidates.some((c) => c.key === candidates[0].key));
});

test("drive-knowledge: a file that fails is a warning, a folder with nothing to read is an error", async () => {
  const d = fakeDrive();
  const session = await d.drive();
  const flaky = { ...session, readHead: async (f, n) => (f.name.startsWith("CANVA") ? Promise.reject(new Error("drive download: HTTP 500")) : session.readHead(f, n)) };
  const { report: [r] } = await readSources([driveEntry()], ctx({ drive: async () => flaky }));
  assert.deepEqual([r.status, r.warnings, r.departments.content], ["read", ["kb: CANVA KNOWLEDGE.md not read: drive download: HTTP 500"], undefined]);
  const none = await readSources([driveEntry({ files: "^nothing$" })], ctx({ drive: d.drive }));
  assert.match(none.report[0].error, /no file of the folder \(6 entries\) matches/);
});

test("knowledge files: a plain file is one page, a cut file loses its last half line, names and long lines stay usable", () => {
  const plain = knowledgePages("# SOP\n\nOne\n\n## Two\n\nThree", { cut: false });
  assert.deepEqual([plain.format, plain.pages.length, plain.pages[0].title], ["plain", 1, "SOP"]);
  assert.ok(!knowledgePages("# SOP\nwhole line\nhalf a li", { cut: true }).pages[0].text.includes("half"));
  assert.equal(plainName("Đơn hàng — MISA KNOWLEDGE"), "don-hang-misa-knowledge");
  assert.deepEqual(wrapLine("aaa bbb ccc", 7), ["aaa bbb", "ccc"]);
  assert.deepEqual(wrapLine("abcdefghij", 4), ["abcd", "efgh", "ij"]);
  const { records } = knowledgeRecords({ source: "kb", name: "A.md", version: "v", target: "it", cut: false, maxChars: 1000, minChars: 100,
    text: crawl([{ title: "A", url: "https://x.example/a", body: body(1) }, { title: "A again", url: "https://x.example/a", body: body(1) }]) });
  assert.equal(records.length, 1, "one address, one page");
});

// ---------- github-docs ----------

test("github-docs: files with a department rule only, one repo failing leaves the others, a foreign department refuses the source", async () => {
  const sop = `# SOP\n\n${"Compare each live listing title with the product brief and note any mismatch. ".repeat(4)}`;
  const asked = [];
  const gh = { api: async (path) => {
    if (path.includes("/dept-hr-admin/")) throw new Error("GitHub 404");
    if (path.includes("/branches/")) return { commit: { sha: "c".repeat(40) } };
    return { tree: ["shopee/SOP.md", "tiktok/SOP.md", "misc/NOTE.md"].map((p) => ({ type: "blob", path: p, size: 900 })) };
  } };
  const entry = { id: "docs", type: "github-docs", owner: "acme", ref: "main", repos: ["dept-hr-admin", "dept-mkt-ecom"], schedule: "every-run", maxChars: 4000, minChars: 100,
    departments: [{ match: "^dept-mkt-ecom:shopee/", to: ["shopee"] }, { match: "^dept-mkt-ecom:tiktok/", to: ["tiktok"] }] };
  const c = ctx({ github: () => gh, githubFile: async (slug, path) => {
    asked.push(`${slug}/${path}`);
    return Buffer.from(sop);
  } });
  const { candidates, report: [r] } = await readSources(checkSources([entry]), c);
  assert.deepEqual(asked, ["acme/dept-mkt-ecom/shopee/SOP.md", "acme/dept-mkt-ecom/tiktok/SOP.md"]);
  assert.deepEqual(candidates.map((x) => [x.record.doc, x.record.target]), [["acme/dept-mkt-ecom:shopee/SOP.md#1", "shopee"], ["acme/dept-mkt-ecom:tiktok/SOP.md#1", "tiktok"]]);
  assert.deepEqual([r.unmapped, r.warnings], [1, ["docs: dept-hr-admin not read: GitHub 404"]]);
  const wrong = await readSources([{ ...entry, departments: [{ match: "^dept-mkt-ecom:", to: ["hr"] }] }], c);
  assert.deepEqual([wrong.candidates.length, wrong.report[0].error], [0, "department hr does not publish to dept-mkt-ecom"]);
});

// ---------- the list ----------

test("source list: another source of a known type is one more config entry, with its own schedule and mapping", async () => {
  const drive = fakeDrive({ "file-sop-00001": ["Packing SOP.md", `# Packing\n\n${"Check the packing list of every order before the courier arrives. ".repeat(6)}`] });
  const packet = { published: "10/12/2026", repos: [{ repo: "other/tool", url: "https://github.com/other/tool", tier: "adopt", rank: 1, category: "x" }, AUDIT.repos[1]] };
  const list = checkSources([auditEntry(),
    auditEntry({ id: "second-audit", url: "https://second.example/", schedule: ["fri"], departments: [{ match: ".", to: "any" }] }),
    driveEntry({ id: "packing", files: "sop\\.md$", prefer: undefined, departments: [{ match: ".", to: ["production"] }] }),
    auditEntry({ id: "weekend", schedule: ["sat", "sun"] }), auditEntry({ id: "retired", schedule: "off" })]);
  const asked = [];
  const { candidates, report } = await readSources(list, ctx({ drive: drive.drive, fetchFn: async (u) => {
    asked.push(u);
    return new Response(page(u.includes("second") ? packet : AUDIT));
  } }));
  assert.deepEqual(asked, ["https://audit.example/", "https://second.example/"], "only the sources due on a Friday");
  assert.deepEqual(candidates.map((c) => [c.source, c.slug ?? c.record.title]), [["audit", "acme/first"], ["audit", "acme/second"], ["second-audit", "other/tool"],
    ["packing", "Packing SOP.md: Packing"]], "a project two sources name is a candidate once");
  assert.deepEqual(report.map((r) => [r.id, r.status, r.open]), [["audit", "read", 2], ["second-audit", "read", 1], ["packing", "read", 1], ["weekend", "not-scheduled", 0], ["retired", "off", 0]]);
  assert.match(sourceLines(report).at(-2), /^source weekend \(vercel-audit\): not scheduled today$/);
});

test("source list: what earlier runs decided is counted, a project free again comes first", async () => {
  const keys = new Map([[projectKey("acme/second"), { closed: false, inFlight: false, lastSelected: {}, last: "deferred" }]]);
  const { candidates } = await readSources([auditEntry()], ctx({ keys, fetchFn: async () => new Response(page(AUDIT)) }));
  assert.deepEqual(candidates.map((c) => [c.slug, c.retry, c.deferred]), [["acme/second", true, true], ["acme/first", false, false]]);
});

test("source list: the shipped config loads, every department in it exists, bad entries are named", async () => {
  assert.doesNotThrow(() => checkSources(shipped));
  assert.deepEqual(shipped.map((s) => s.type).sort(), ["drive-files", "drive-knowledge", "github-docs", "vercel-audit"]);
  for (const d of shipped.flatMap((s) => s.departments).flatMap((r) => (r.to === "any" ? [] : r.to))) assert.ok(factory.targets[d], d);
  const bad = (entry, re) => assert.throws(() => checkSources([auditEntry(), entry]), re);
  bad(auditEntry(), /sources\[1\]\.id/);
  bad(auditEntry({ id: "b", type: "rss" }), /sources\[1\]\.type: one of vercel-audit, drive-knowledge, drive-files, github-docs/);
  bad(auditEntry({ id: "b", folderId: "x" }), /sources\[1\]\.folderId: not a key of type vercel-audit/);
  bad(auditEntry({ id: "b", schedule: "weekly" }), /sources\[1\]\.schedule/);
  bad(auditEntry({ id: "b", schedule: ["friday"] }), /sources\[1\]\.schedule/);
  bad(auditEntry({ id: "b", url: "http://audit.example/" }), /sources\[1\]: url/);
  bad(auditEntry({ id: "b", departments: [{ match: "(", to: ["it"] }] }), /sources\[1\]\.departments/);
  bad(driveEntry({ departments: [{ match: ".", to: ["it", "hr"] }] }), /to: one department id/);
  bad(driveEntry({ departments: [{ match: ".", to: "any" }] }), /to: one department id/);
  bad(driveEntry({ headBytes: 0 }), /headBytes/);
  const { report: [r] } = await readSources([auditEntry({ departments: [{ match: ".", to: ["finance"] }] })], ctx({ fetchFn: async () => assert.fail("not read") }));
  assert.match(r.error, /"finance" is not a department id/);
});
