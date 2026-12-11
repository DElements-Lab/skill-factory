// Type "drive-knowledge": the Markdown knowledge files in one folder of the company Drive, read with the service account
// of config/sources.json `drive`. The group a department rule sees is the file name; a file without a rule is not
// read. The files run up to several GB, so only the first `headBytes` of each are read (Range); a file cut that way
// leaves out its last page, which is incomplete. Pages whose title or address matches `prefer` (how-to pages) come first.
import { FILE_ID_RE } from "../drive.mjs";
import { interleave } from "../docs.mjs";
import { knowledgeRecords } from "../knowledge.mjs";
import { docKey } from "../state.mjs";

export const KIND = "doc";
export const KEYS = ["folderId", "files", "headBytes", "maxChars", "minChars", "prefer"];
const CONCURRENCY = 4;

export function check(s, { isRegex }) {
  const bad = [];
  const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  if (typeof s.folderId !== "string" || !FILE_ID_RE.test(s.folderId)) bad.push("folderId");
  if (!isRegex(s.files)) bad.push("files (a regular expression on the file name)");
  if (!int(s.headBytes, 1000, 33_554_432)) bad.push("headBytes (1000-33554432)");
  if (!int(s.maxChars, 1000, 40000)) bad.push("maxChars (1000-40000)");
  if (!int(s.minChars, 100, 5000)) bad.push("minChars (100-5000)");
  if (s.prefer !== undefined && !isRegex(s.prefer)) bad.push("prefer (a regular expression)");
  return bad;
}

export async function read(s, { drive, departmentsOf }) {
  const session = await drive();
  const wanted = new RegExp(s.files, "iu");
  const listing = (await session.listFolder(s.folderId)).filter((f) => typeof f?.name === "string").sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  const names = new Set();
  let skipped = 0;
  for (const f of listing) {
    // A folder or a Google Doc (no size), an archive, a second copy under the same name.
    if (!wanted.test(f.name) || !(Number(f.size) > 0) || names.has(f.name)) {
      skipped++;
      continue;
    }
    names.add(f.name);
    const departments = departmentsOf(f.name);
    if (departments) files.push({ ...f, departments });
  }
  if (!files.length) throw new Error(`no file of the folder (${listing.length} entries) matches files and a department rule`);
  const warnings = [];
  const perFile = files.map(() => []);
  let pages = 0;
  let cutFiles = 0;
  const readOne = async (f, i) => {
    try {
      const { body, cut } = await session.readHead(f, s.headBytes);
      const got = knowledgeRecords({ source: s.id, name: f.name, version: String(f.md5Checksum ?? f.modifiedTime ?? "unknown"), target: f.departments[0],
        text: body.toString("utf8"), cut, maxChars: s.maxChars, minChars: s.minChars });
      pages += got.pages;
      if (cut) cutFiles++;
      perFile[i] = got.records.map((record) => ({ kind: KIND, key: docKey(record.doc), departments: f.departments, record }));
    } catch (err) {
      warnings.push(`${s.id}: ${f.name} not read: ${String(err?.message ?? err).slice(0, 160)}`);
    }
  };
  const queue = files.entries();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (const [i, f] of queue) await readOne(f, i);
  }));
  if (warnings.length === files.length) throw new Error(warnings[0]);
  // One page of each file in turn, how-to pages of every file before the rest.
  const prefer = s.prefer ? new RegExp(s.prefer, "iu") : null;
  const first = (c) => Boolean(prefer?.test(`${c.record.page.title} ${c.record.page.url ?? ""}`));
  const candidates = [...interleave(perFile.map((l) => l.filter(first))), ...interleave(perFile.map((l) => l.filter((c) => !first(c))))];
  return { listed: files.length, candidates, warnings,
    info: `${files.length} files read (${cutFiles} only their first ${Math.round(s.headBytes / 1000)} kB), ${pages} pages, ${skipped} other entries skipped` };
}
