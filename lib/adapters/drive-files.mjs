// Type "drive-files": single Markdown files all over the company Drive, the ones bin/drive-filter.mjs let through
// (docs/sources.md). The list names ids, md5 and department only. A file whose content is no longer the one that was
// filtered is not read until the filter sees it again: what was added to it since could be a secret or a client's data.
// The group a department rule sees is the department of the list.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { docParts, interleave } from "../docs.mjs";
import { FILE_ID_RE } from "../drive.mjs";
import { clock, wrapLine } from "../knowledge.mjs";
import { docKey } from "../state.mjs";

export const KIND = "doc";
export const KEYS = ["list", "maxBytes", "maxChars", "minChars"];
const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
const CONCURRENCY = 4;

export function check(s) {
  const bad = [];
  const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  if (typeof s.list !== "string" || !/^config\/[a-z0-9-]+\.json$/.test(s.list)) bad.push("list (config/<name>.json)");
  if (!int(s.maxBytes, 1000, 4_000_000)) bad.push("maxBytes (1000-4000000)");
  if (!int(s.maxChars, 1000, 40000)) bad.push("maxChars (1000-40000)");
  if (!int(s.minChars, 100, 5000)) bad.push("minChars (100-5000)");
  return bad;
}

/** The filter's list, checked: anything but public or internal text stops the source. */
export function readList(text) {
  const files = JSON.parse(text)?.files;
  if (!Array.isArray(files)) throw new Error("the list has no files");
  for (const f of files) {
    if (!FILE_ID_RE.test(String(f?.id)) || !/^[0-9a-f]{32}$/.test(String(f.md5)) || typeof f.department !== "string" || !["public", "internal"].includes(f.label)) {
      throw new Error(`bad entry ${String(f?.id).slice(0, 12)}: id, md5, department, label (public or internal)`);
    }
  }
  return files;
}

/** One file as draft-skills records. Names stay out: the key and the title hold the file id and its first heading. */
export function fileRecords({ source, file, text, maxChars, minChars }) {
  const path = `${file.id}.md`;
  const heading = text.match(/^#{1,3}\s+(.+)$/m)?.[1] ?? text.match(/^name:\s*(.+)$/m)?.[1] ?? "document";
  const parts = docParts(text.split("\n").flatMap((l) => wrapLine(l)).join("\n"), { maxChars, minChars });
  return parts.map((lines, i) => {
    const transcript = lines.map((line, n) => ({ at: clock(n + 1), seconds: n + 1, text: line }));
    return {
      videoId: null, issue: null, project: null, doc: `drive/${source}:${path}#${i + 1}`,
      title: `${heading.replace(/[*_`]/g, "").trim().slice(0, 120)}${parts.length > 1 ? ` (part ${i + 1} of ${parts.length})` : ""}`,
      creator: "company Drive", language: "unknown", transcript, transcriptChars: transcript.reduce((n, l) => n + l.text.length, 0),
      repo: `drive/${source}`, path, part: i + 1, commit: file.md5, target: file.department,
    };
  });
}

export async function read(s, { drive, departmentsOf, listText = () => readFileSync(join(ROOT, s.list), "utf8") }) {
  const files = readList(listText()).map((f) => ({ ...f, to: departmentsOf(f.department) })).filter((f) => f.to);
  if (!files.length) throw new Error("no file of the list has a department rule");
  const session = await drive();
  const perFile = files.map(() => []);
  const errors = [];
  let changed = 0;
  const readOne = async (f, i) => {
    try {
      const meta = await session.fileMeta(f.id);
      if (meta.trashed || meta.md5Checksum !== f.md5) {
        changed++;
        return;
      }
      const { body } = await session.download({ ...meta, id: f.id }, s.maxBytes);
      perFile[i] = fileRecords({ source: s.id, file: { ...f, department: f.to[0] }, text: body.toString("utf8"), maxChars: s.maxChars, minChars: s.minChars })
        .map((record) => ({ kind: KIND, key: docKey(record.doc), departments: f.to, record }));
    } catch (err) {
      errors.push(`${f.id.slice(0, 8)}: ${String(err?.message ?? err).slice(0, 120)}`);
    }
  };
  const queue = files.entries();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (const [i, f] of queue) await readOne(f, i);
  }));
  if (errors.length === files.length) throw new Error(`none of ${files.length} files readable, first ${errors[0]}`);
  // One line for all of them: the service account missing on one folder fails every file in it the same way.
  const warnings = errors.length ? [`${s.id}: ${errors.length} of ${files.length} files not read, first ${errors[0]}`] : [];
  return { listed: files.length, candidates: interleave(perFile), warnings,
    info: `${files.length - changed - errors.length} files read${changed ? `, ${changed} changed or in the trash since the filter ran` : ""}` };
}
