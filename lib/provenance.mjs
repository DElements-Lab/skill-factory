// PROVENANCE.md written next to every skill the factory stages: where it came from and what each layer found.
// It is installed with the skill, so it never quotes the lines layer 1 removed (only their position and hash), nor
// the transcript a skill was drafted from.

const list = (items, empty = "none") => (items.length ? items.map((s) => `- ${s}`).join("\n") : `- ${empty}`);
const code = (s) => `\`${String(s).replace(/`/g, "'")}\``;

/** Free text written by the sources (names and places of similar skills): plain name and path characters only, cut. */
export const plainCode = (s) => `\`${String(s).replace(/[^\w.@+:/-]+/g, " ").trim().slice(0, 160)}\``;

/** The closest existing skills layer 1b found, for the reviewer and whoever reads the installed PROVENANCE.md. */
export function duplicateSection(similar, duplicateAt) {
  const closest = similar.length ? similar.map((s) => `${plainCode(s.name)} in ${plainCode(s.where)}: ${s.score}`).join("; ") : "nothing to compare";
  return `
## Duplicate check (script, before AI; refused at ${duplicateAt})
- Closest: ${closest}
`;
}

/**
 * A library creator name as it may appear in an installed file: letters, digits, spaces, "-" and "_" only (no dot, so
 * no host or file name), at most 40 characters. The caller still runs layer 3 on it: words alone can be an instruction.
 */
export const plainCreator = (s) => String(s ?? "").normalize("NFKC").replace(/[^\p{L}\p{M}\p{N} _-]+/gu, " ").replace(/ {2,}/g, " ").trim().slice(0, 40).trim();
/** The drafter's one-line reason, as plainCreator but up to 200 characters, commas and full stops kept. Layer 3 still runs on it. */
export const plainReason = (s) => String(s ?? "").normalize("NFKC").replace(/[^\p{L}\p{M}\p{N} ,_-]+/gu, " ").replace(/ {2,}/g, " ").trim().slice(0, 200).trim();

/**
 * Where a drafted skill came from: the library video, its creator and the moments each step was drawn from. Never the
 * quotes: they are the speaker's words under no licence, so they stay in the factory's run report on the IT Mac.
 * @param {{ videoId: string }} record
 * @param {{ steps: { at: string }[] }} skill a checked skill card
 * @param {{ run: string, agent: string, creator: string|null }} o `creator`: plainCreator output that passed layer 3, or null
 */
export function videoSection(record, skill, { run, agent, creator }) {
  return `
## Source (draft-skills, run ${run})
- Drafted by agent ${plainCode(agent)} from library video ${plainCode(record.videoId)}; creator ${creator ? code(plainCreator(creator)) : "unknown"}
- Steps drawn from the video at: ${skill.steps.map((s) => s.at).join(", ")}
- Written in the drafter's own words; the transcript is not copied here (the video carries no licence)
`;
}
const finding = (f) => `${f.rule}${f.count ? ` (${f.count})` : ""}${f.sample?.length ? `: ${f.sample.map(code).join(", ")}` : ""}`;

/**
 * @param {object} p
 * @param {string} p.slug
 * @param {"manual-import"|"generated"} p.origin
 * @param {string} p.source human-readable source (file name, URL)
 * @param {string} p.sourceSha256 hash of the source text as received
 * @param {string} p.date ISO date of the import
 * @param {{ repos: string[], lineNo: number, sha256: string }[]} p.removed layer 1 removals
 * @param {{ fails: object[], warns: object[] }} p.scan layer 3 result
 * @param {{ target: string|null, method: string, matched: string[] }} p.route
 * @param {string[]} p.repos repositories the staged skill still links
 */
export function renderProvenance(p) {
  return `# Provenance: ${p.slug}

- Origin: ${p.origin}
- Source: ${code(p.source.slice(0, 120))}
- Source SHA-256: ${p.sourceSha256}
- Imported: ${p.date}
- Route: ${p.route.target ?? "undecided"} (${p.route.method}${p.route.matched.length ? `; matched ${p.route.matched.join(", ")}` : ""})

## Layer 1: lines removed for linking rejected repositories
${list(p.removed.map((r) => `${r.repos.join(", ")}: body line ${r.lineNo}, sha256 ${r.sha256.slice(0, 16)}`))}

## Layer 3: script checks
Refused on:
${list(p.scan.fails.map(finding))}

For the reviewer:
${list(p.scan.warns.map(finding))}

## Repositories linked (${p.repos.length})
${list(p.repos)}
`;
}

/**
 * Where a skill drafted from a factory request came from (lib/issues.mjs): the issue, who filed it and the lines of
 * the request each step was drawn from. The request text itself stays in the issue.
 * @param {{ issue: string }} record issueRecord output: `issue` is "owner/repo#n", built by lib/issues.mjs
 * @param {{ steps: { at: string }[] }} skill a checked skill card
 * @param {{ run: string, agent: string, creator: string|null }} o `creator`: the requester, plainCreator output that passed layer 3, or null
 */
/** A skill drafted from a project the Audit rates (lib/projects.mjs): which project, at which commit, why that department. */
export function projectSection(record, skill, { run, agent, why }) {
  const line = (at) => at.split(":").reduce((n, v) => n * 60 + Number(v), 0);
  return `
## Source (draft-skills, run ${run})
- Drafted by agent ${plainCode(agent)} from GitHub project ${code(record.project)} at commit ${code(record.commit)}, licence ${code(record.licence)}; Audit tier ${code(record.tier ?? "unknown")}, category ${code(record.category ?? "unknown")}
- Department ${code(skill.department)}, chosen by the drafter for what that department does${why ? `: ${code(why)}` : ""}
- Steps drawn from lines of the Audit notes and README: ${skill.steps.map((s) => line(s.at)).join(", ")}
- Written in the drafter's own words; nothing of the project is copied here
`;
}

/** A skill drafted from a document (lib/docs.mjs, lib/knowledge.mjs): which file, part and version, and its department. */
export function docSection(record, skill, { run, agent }) {
  const line = (at) => at.split(":").reduce((n, v) => n * 60 + Number(v), 0);
  const from = record.knowledge
    ? `company knowledge file ${code(record.knowledge)} on Drive, page ${code(record.page.url ?? record.page.title)}, part ${record.part}, file md5 ${code(record.commit)}`
    : `department document ${code(record.repo)} file ${code(record.path)}, part ${record.part}, at commit ${code(record.commit)}`;
  return `
## Source (draft-skills, run ${run})
- Drafted by agent ${plainCode(agent)} from ${from}
- Department ${code(record.target)}: ${record.knowledge ? "the one config/sources.json maps the file to" : "the one that owns the document; the skill is released into that repo only"}
- Steps drawn from lines of the document part: ${skill.steps.map((s) => line(s.at)).join(", ")}
- Written in the drafter's own words; no customer data, prices, contract terms or personal data are copied here
`;
}

export function issueSection(record, skill, { run, agent, creator }) {
  const line = (at) => at.split(":").reduce((n, v) => n * 60 + Number(v), 0);
  return `
## Source (draft-skills, run ${run})
- Drafted by agent ${plainCode(agent)} from factory request ${code(record.issue)}; requested by ${creator ? code(plainCreator(creator)) : "unknown"}
- Steps drawn from request lines: ${skill.steps.map((s) => line(s.at)).join(", ")}
- Written in the drafter's own words from the request
`;
}
