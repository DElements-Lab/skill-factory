// PROVENANCE.md written next to every skill the factory stages: where it came from and what each layer found.
// It is installed with the skill, so it never quotes the lines layer 1 removed (only their position and hash).

const list = (items, empty = "none") => (items.length ? items.map((s) => `- ${s}`).join("\n") : `- ${empty}`);
const code = (s) => `\`${String(s).replace(/`/g, "'")}\``;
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
