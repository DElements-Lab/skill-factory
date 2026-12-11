// Type "github-docs": the SOW, SOPs and knowledge notes inside the department repos (user's choice of 10/12). The group
// a department rule sees is "repo:path"; a file without a rule is not read. The department must be one that publishes to
// that very repo: what a department wrote never becomes a skill of another one.
import { docFiles, docParts, docRecord, interleave } from "../docs.mjs";
import { docKey } from "../state.mjs";

export const KIND = "doc";
export const KEYS = ["owner", "repos", "ref", "maxChars", "minChars"];
const NAME_RE = /^[\w.-]+$/;

export function check(s) {
  const bad = [];
  if (typeof s.owner !== "string" || !NAME_RE.test(s.owner)) bad.push("owner");
  if (!Array.isArray(s.repos) || !s.repos.length || !s.repos.every((r) => typeof r === "string" && NAME_RE.test(r))) bad.push("repos (names, without the owner)");
  if (typeof s.ref !== "string" || !/^(?!.*\.\.)[\w./-]{1,100}$/.test(s.ref)) bad.push("ref (a branch)");
  if (!Number.isInteger(s.maxChars) || s.maxChars < 1000 || s.maxChars > 40000) bad.push("maxChars (1000-40000)");
  if (!Number.isInteger(s.minChars) || s.minChars < 100 || s.minChars > 5000) bad.push("minChars (100-5000)");
  return bad;
}

export async function read(s, { github, githubFile, targets, departmentsOf }) {
  const gh = github();
  const perRepo = [];
  const warnings = [];
  let listed = 0;
  for (const repo of s.repos) {
    const found = [];
    const files = [];
    try {
      const commit = (await gh.api(`/repos/${s.owner}/${repo}/branches/${encodeURIComponent(s.ref)}`))?.commit?.sha;
      if (typeof commit !== "string") throw new Error("branch not readable");
      const tree = await gh.api(`/repos/${s.owner}/${repo}/git/trees/${commit}?recursive=1`);
      for (const path of docFiles(tree?.tree ?? [], { minChars: s.minChars })) {
        const departments = departmentsOf(`${repo}:${path}`);
        if (departments) files.push({ path, commit, departments });
      }
    } catch (err) {
      warnings.push(`${s.id}: ${repo} not read: ${String(err?.message ?? err).slice(0, 160)}`);
      continue;
    }
    const wrong = files.find((f) => targets[f.departments[0]] !== repo);
    if (wrong) throw new Error(`department ${wrong.departments[0]} does not publish to ${repo}`);
    for (const { path, commit, departments } of files) {
      listed++;
      try {
        const parts = docParts((await githubFile(`${s.owner}/${repo}`, path, commit)).toString("utf8"), s);
        parts.forEach((lines, i) => {
          const record = docRecord({ owner: s.owner, repo, path, n: i + 1, of: parts.length, commit, target: departments[0], lines });
          found.push({ kind: KIND, key: docKey(record.doc), departments, record });
        });
      } catch (err) {
        warnings.push(`${s.id}: ${repo}/${path} not read: ${String(err?.message ?? err).slice(0, 160)}`);
      }
    }
    perRepo.push(found);
  }
  return { listed, candidates: interleave(perRepo), warnings, info: `${listed} files` };
}
