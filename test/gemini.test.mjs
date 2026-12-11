// Department libraries for Gemini web: which skills go in, the same bytes for the same skills, and no write that would
// take skills away because a repo was not read.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../bin/gemini-sync.mjs";
import { main as catalog } from "../bin/catalog.mjs";
import { demote, loadGeminiConfig, renderEntry, renderLibrary, whyNot } from "../lib/gemini.mjs";

const factory = JSON.parse(readFileSync(new URL("../config/factory.json", import.meta.url), "utf8"));
const raw = readFileSync(new URL("../config/gemini.json", import.meta.url), "utf8");
const skill = (name, body = "Do it.\n\n## Steps\n1. Read the list the person pastes.\n") => `---\nname: ${name}\ndescription: Checks ${name} for staff\n---\n\n# Title\n\nChecks ${name} for staff\n\n${body}`;
const ok = { results: { gemini_web: { verdict: "pass" }, safe: { verdict: "pass" } } };
const row = (slug, over = {}) => ({ id: `dept-hr-admin/skills/hr-auto/${slug}/SKILL.md`, slug, department: "hr", repo: "dept-hr-admin", path: `skills/hr-auto/${slug}/SKILL.md`,
  blob: "a".repeat(40), tag: null, description: `Checks ${slug} for staff`, status: "released", review: ok, ...over });

test("the config in the repo loads and every entry fits Gemini's limits", () => {
  const cfg = loadGeminiConfig(raw, factory.departments);
  for (const lib of cfg.libraries) {
    const md = renderEntry(lib, cfg);
    assert.match(md, new RegExp(`^---\\nname: ${lib.skill}\\ndescription: "[^"\\n]{20,1024}"\\n---\\n`));
    assert.ok(md.includes(`${lib.skill}-library.md`));
  }
  assert.throws(() => loadGeminiConfig({ ...JSON.parse(raw), libraries: [{ department: "nope" }] }, factory.departments), /department/);
});

test("only released, reviewed, safe skills a web chat can follow go in", () => {
  const t = skill("a-b");
  assert.equal(whyNot(row("a-b"), t), null);
  assert.match(whyNot(row("a-b", { status: "superseded" }), t), /status/);
  assert.match(whyNot(row("a-b", { path: ".agents/skills/x/SKILL.md" }), t), /setup/);
  assert.match(whyNot(row("a-b", { review: null }), t), /not reviewed/);
  assert.match(whyNot(row("a-b", { review: { results: { ...ok.results, gemini_web: { verdict: "fail", why: "needs command:git" } } } }), t), /command:git/);
  assert.match(whyNot(row("a-b", { review: { results: { ...ok.results, safe: { verdict: "fail", why: "hidden" } } } }), t), /safety/);
  assert.match(whyNot(row("a-b"), skill("a-b", "Read references/runbook.md first.\n")), /files/);
  assert.match(whyNot(row("a-b"), null), /not read/);
});

test("sections: title and repeated description dropped, headings down, fences untouched", () => {
  assert.equal(demote("# T\n\nChecks it\n\n## Steps\n```\n# not a heading\n```\n", "Checks it"), "### Steps\n```\n# not a heading\n```");
});

test("the library is the same for the same skills, whatever their order", () => {
  const cfg = loadGeminiConfig(raw, factory.departments);
  const lib = cfg.libraries.find((l) => l.department === "hr");
  const rows = [row("b-b"), row("a-a", { tag: "skills/v1.0.2" }), row("c-c", { department: "it" })];
  const texts = new Map(rows.map((r) => [r.id, skill(r.slug)]));
  const one = renderLibrary(lib, rows, texts, cfg);
  assert.equal(one.text, renderLibrary(lib, [...rows].reverse(), texts, cfg).text);
  assert.deepEqual(one.skills, [{ slug: "a-a", version: "skills/v1.0.2" }, { slug: "b-b", version: "aaaaaaa" }]);
  assert.match(one.text, /## a-a\n\nBản: skills\/v1\.0\.2\nDùng khi: Checks a-a for staff\n\nDo it\./);
});

/** A repo checkout, its catalog, a key, and a fake Drive holding one file. */
async function setup() {
  const w = mkdtempSync(join(tmpdir(), "sf-gemini-"));
  const dir = join(w, "dept-hr-admin");
  mkdirSync(join(dir, "skills/hr-auto/pay-check"), { recursive: true });
  writeFileSync(join(dir, "skills/hr-auto/pay-check/SKILL.md"), skill("pay-check"));
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(await catalog(["--out", join(w, "cat"), "--cards", "none", `dept-hr-admin=${dir}`]), 0);
  } finally {
    console.log = log;
  }
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  writeFileSync(join(w, "key.json"), JSON.stringify({ type: "service_account", client_email: "x@y", private_key: privateKey }));
  const cfg = JSON.parse(raw);
  cfg.libraries = cfg.libraries.filter((l) => l.department === "hr").map((l) => ({ ...l, fileId: "file-id-of-hr" }));
  writeFileSync(join(w, "gemini.json"), JSON.stringify(cfg));
  const drive = { body: Buffer.from("old"), writes: 0 };
  const meta = () => ({ id: "file-id-of-hr", trashed: false, md5Checksum: createHash("md5").update(drive.body).digest("hex") });
  const fetchFn = async (url, init = {}) => {
    if (url.includes("/token")) return Response.json({ access_token: "t" });
    if (init.method === "PATCH") {
      assert.match(url, /^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\/file-id-of-hr\?supportsAllDrives=true&uploadType=media/);
      drive.body = Buffer.from(init.body);
      drive.writes++;
    }
    return Response.json(meta());
  };
  const run = (...args) => main(["--catalog", join(w, "cat"), "--out", join(w, "out"), "--gemini", join(w, "gemini.json"), "--push", "--key", join(w, "key.json"), ...args], { fetchFn, log: () => {} });
  return { w, dir, drive, run };
}

test("push writes once, then leaves the same bytes alone", async () => {
  const { dir, drive, run } = await setup();
  assert.equal(await run(`dept-hr-admin=${dir}`), 0);
  assert.equal(drive.writes, 1);
  assert.match(drive.body.toString(), /## pay-check/);
  assert.equal(await run(`dept-hr-admin=${dir}`), 0);
  assert.equal(drive.writes, 1);
});

test("a repo not read keeps the Drive file and fails the run", async () => {
  const { w, drive, run } = await setup();
  assert.equal(await run(`dept-it=${w}`), 1);
  assert.equal(drive.writes, 0);
  assert.match(readFileSync(join(w, "out/gemini-report.json"), "utf8"), /not read this run/);
});
