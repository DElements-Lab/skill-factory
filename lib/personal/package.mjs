import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";
import { sha256, SLUG_RE } from "../skillfile.mjs";
import { zipEntries } from "../zip.mjs";

const run = promisify(execFile);
const importer = fileURLToPath(new URL("../../bin/import-manual.mjs", import.meta.url));
const validator = fileURLToPath(new URL("../../tools/validate-skills.mjs", import.meta.url));
const MAX_BYTES = 256 * 1024; // Matches the manual import staging limit.
const DOS_DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

async function runCheck(script, args, cwd, failure) {
  // The two local checks do not need inherited credentials or Node startup flags.
  // Keep their stdout and stderr out of the caller's logs, including on failure.
  const env = process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {};
  try {
    await run(process.execPath, [script, ...args], { cwd, env, windowsHide: true });
  } catch {
    throw new Error(failure);
  }
}

// A single stored ZIP entry. DOS 1980-01-01 at 00:00 is constant across time zones.
function skillArchive(path, data) {
  const filename = Buffer.from(path, "utf8");
  const checksum = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // minimum reader version
  local.writeUInt16LE(0x0800, 6); // UTF-8 filename
  local.writeUInt16LE(0x0021, 12); // DOS date
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(filename.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4); // created by ZIP 2.0, DOS-compatible attributes
  local.copy(central, 6, 4, 30); // common entry fields through extra-field length
  central.writeUInt32LE(0x20, 38); // ordinary archive file

  const directoryOffset = local.length + filename.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8); // entries on this disk
  end.writeUInt16LE(1, 10); // entries in total
  end.writeUInt32LE(central.length + filename.length, 12);
  end.writeUInt32LE(directoryOffset, 16);
  return Buffer.concat([local, filename, data, central, filename, end]);
}

/** Stage, validate, and package one personal draft. Host behavior is checked separately. */
export async function packagePersonalSkill({ name, text }) {
  if (typeof name !== "string" || !SLUG_RE.test(name) || DOS_DEVICE.test(name)) {
    throw new Error("Invalid portable skill name");
  }
  if (typeof text !== "string" || !text.isWellFormed() || Buffer.byteLength(text) > MAX_BYTES) {
    throw new Error("Invalid or oversized UTF-8 skill text");
  }
  const work = await mkdtemp(join(tmpdir(), "personal-skill-"));
  try {
    const drafts = join(work, "drafts");
    const stage = join(work, "stage");
    await mkdir(drafts);
    await writeFile(join(drafts, "draft.md"), text, { mode: 0o600 });
    await runCheck(importer, [drafts, "--out", stage, "--origin", "generated"], work, "Skill importer failed");
    // The importer exits successfully for a refused draft. Require exactly one staged result.
    const { results } = JSON.parse(await readFile(join(stage, "report.json"), "utf8"));
    const [result] = results;
    if (results.length !== 1 || result.status !== "staged" || result.slug !== name) {
      throw new Error("Importer did not stage the selected skill");
    }
    const bytes = await readFile(join(stage, result.dir, "SKILL.md"));
    const expected = Buffer.from(text.replace(/\r\n/g, "\n"), "utf8");
    if (result.removedRepos.length || !bytes.equals(expected)) {
      throw new Error("Staging changed the proposed skill content");
    }

    const layout = join(work, "validate");
    const folder = join(layout, "skills", name);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "SKILL.md"), bytes, { mode: 0o600 });
    await writeFile(join(layout, "assignments.conf"), `${name} personal\n`);
    await runCheck(validator, [layout], work, "Package validation failed");

    const path = `${name}/SKILL.md`;
    const archive = skillArchive(path, bytes);
    const entries = zipEntries(archive, { match: /.*/, maxBytes: MAX_BYTES });
    if (entries.length !== 1 || entries[0].name !== path || !entries[0].data.equals(bytes)) {
      throw new Error("Packaged skill did not match the validated file");
    }
    return { archive, skillText: bytes.toString("utf8"), skillSha256: sha256(bytes), archiveSha256: sha256(archive) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
