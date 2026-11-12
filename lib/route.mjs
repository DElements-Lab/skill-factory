// Pick the target skills repo from a routing table, before any AI is asked.
// Table lines: "<target><TAB><regex>" (case-insensitive), "#" starts a comment. Matching uses the skill name,
// description and headings only: a long body mentions too many topics to say what the skill is for.

/** @returns {{ target: string, re: RegExp }[]} */
export function loadRoutes(tsv) {
  const routes = [];
  for (const [i, raw] of tsv.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const tab = line.indexOf("\t");
    if (tab < 1) throw new Error(`routing line ${i + 1}: expected "<target><TAB><regex>"`);
    routes.push({ target: line.slice(0, tab).trim(), re: new RegExp(line.slice(tab + 1).trim(), "i") });
  }
  return routes;
}

/**
 * @param {{ name?: string, description?: string }} fields frontmatter fields
 * @param {string} body skill body
 * @returns {{ target: string | null, method: "table" | "table-shared" | "needs-ai", matched: string[] }}
 *   one department matched: that department; two or more: the shared repo "common"; none: the AI decides.
 */
export function route(fields, body, routes) {
  const headings = body.split("\n").filter((l) => /^#{1,3}\s/.test(l)).join("\n");
  const text = [fields.name ?? "", fields.description ?? "", headings].join("\n");
  const matched = [...new Set(routes.filter((r) => r.re.test(text)).map((r) => r.target))];
  if (matched.length === 1) return { target: matched[0], method: "table", matched };
  if (matched.length > 1) return { target: "common", method: "table-shared", matched };
  return { target: null, method: "needs-ai", matched };
}
