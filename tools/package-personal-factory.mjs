#!/usr/bin/env node
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { storedArchive } from "../lib/personal/package.mjs";
import { sha256 } from "../lib/skillfile.mjs";
import { zipEntries } from "../lib/zip.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FOLDER = "personal-skill-factory";
const OUTPUT = FOLDER + ".zip";
const ENGINE_FILES = [
  "agent", "checks", "dedup", "draft", "links", "projects", "provenance", "publish", "route",
  "skillfile", "state", "tool", "upstream", "zip",
];
const FILES = [
  ["SKILL.md", "distribution/personal-skill-factory/SKILL.md"],
  "bin/personal-skill-factory.mjs", "bin/import-manual.mjs", "tools/validate-skills.mjs",
  "config/factory.json", "config/rejected-repos.txt", "config/routing.tsv", "config/rules.tsv",
  "config/personal/request.schema.json", "config/personal/plan.schema.json",
  "apps/factory-web/example.json", "apps/factory-web/server.mjs", "apps/factory-web/public/app.js",
  "apps/factory-web/public/index.html", "apps/factory-web/public/style.css",
  ...ENGINE_FILES.map((name) => "lib/" + name + ".mjs"),
  ...(await readdir(join(ROOT, "lib/personal"))).filter((name) => name.endsWith(".mjs")).sort()
    .map((name) => "lib/personal/" + name),
];

async function bundle(destination) {
  const entries = await Promise.all(FILES.map(async (file) => {
    const [target, source] = Array.isArray(file) ? file : [file, file];
    return { name: FOLDER + "/" + target, data: await readFile(join(ROOT, source)) };
  }));
  const files = Object.fromEntries(entries.map(({ name, data }) => [name.slice(FOLDER.length + 1), sha256(data)]));
  const release = { version: 1, digest: sha256(JSON.stringify(files)), files };
  entries.push({ name: FOLDER + "/factory-version.json", data: Buffer.from(JSON.stringify(release, null, 2) + "\n") });
  const zip = storedArchive(entries);
  const checked = zipEntries(zip, { match: /.*/, maxBytes: zip.length });
  if (checked.length !== entries.length ||
      checked.some(({ name, data }, i) => entries[i].name !== name || !entries[i].data.equals(data))) {
    throw new Error("Install archive failed the content check");
  }

  const dir = resolve(destination);
  await mkdir(dir, { mode: 0o700 });
  try {
    await writeFile(join(dir, OUTPUT), zip, { mode: 0o600 });
    await writeFile(join(dir, "SHA256SUMS"), sha256(zip) + "  " + OUTPUT + "\n", { mode: 0o600 });
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  console.log(OUTPUT + " built and checked");
}

try {
  const [destination, ...extra] = process.argv.slice(2);
  if (!destination || extra.length || destination.startsWith("-")) {
    throw new Error("Usage: node tools/package-personal-factory.mjs <new-output-dir>");
  }
  await bundle(destination);
} catch (error) {
  console.error("Skill Factory package:", error.message);
  process.exitCode = 1;
}
