// tools/validate-skills.mjs (the copy every Mac and CI trusts) on the layouts of the department repos: skills sit in the
// platform or team folder of a split repo, never in its root skills/; the Common-Skills submodule is not a platform.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VALIDATOR = join(dirname(fileURLToPath(import.meta.url)), "../tools/validate-skills.mjs");
const skill = (path) => [`${path}/SKILL.md`, `---\nname: ${path.split("/").at(-1)}\ndescription: "Test."\n---\n\n# Test\n`];
function check(files, conf = "") {
  const dir = mkdtempSync(join(tmpdir(), "sf-validator-"));
  for (const [path, text] of [...files, ["assignments.conf", conf]]) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const plan = join(dir, "../", `${dir.split(/[\\/]/).at(-1)}.plan`);
  const r = spawnSync(process.execPath, [VALIDATOR, dir, "--plan", plan], { encoding: "utf8" });
  return { ok: r.status === 0, out: r.stdout + r.stderr, plan: r.status === 0 ? readFileSync(plan, "utf8") : null };
}

test("team folders: teams/<team>/skills/<slug>, the team is the group in assignments.conf", () => {
  const r = check([skill("teams/music/skills/voice"), ["teams/music/TEAM.md", "x"], ["teams/graphic/skills/README.md", "# none yet\n"]], "music coder\ngraphic main\n");
  assert.ok(r.ok, r.out);
  assert.equal(r.plan, "coder voice teams/music/skills/voice\n");
});

test("a split repo keeps nothing in its root skills/; a repo with one unsplit team folder may", () => {
  for (const unit of ["shopee/skills/listing", "teams/music/skills/voice"]) {
    const r = check([skill(unit), skill("skills/shopee-auto/left-behind")]);
    assert.ok(!r.ok && /left-behind: this repo is split into units: move the skill to one of /.test(r.out), r.out);
  }
  const it = check([skill("skills/it-auto/one"), ["teams/it/TEAM.md", "x"]], "it-auto main\n");
  assert.ok(it.ok, it.out);
});

test("common-skills/ is the submodule, not a platform; an unknown group and a secret in a team folder are refused", () => {
  const ok = check([skill("skills/hr-auto/one"), skill("common-skills/skills/shared-one")], "hr-auto main\n");
  assert.ok(ok.ok, ok.out);
  assert.match(check([skill("teams/music/skills/voice")], "musik main\n").out, /unknown skill or group "musik"/);
  assert.match(check([skill("teams/music/skills/voice"), ["teams/music/notes.md", `ghp_${"a".repeat(36)}`]]).out, /teams\/music\/notes\.md: contains a GitHub token/);
});

test("a repo waiting for its first skill passes; a folder that is no skills repo does not", () => {
  assert.ok(check([["skills/README.md", "# skills\n"]], "hr-auto main\n").ok);
  assert.match(check([["README.md", "x"]]).out, /no skill directories found/);
});
