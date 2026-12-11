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

/** What a skill says it is for: its name, description and headings. */
export function routeText(fields, body) {
  const headings = body.split("\n").filter((l) => /^#{1,3}\s/.test(l)).join("\n");
  return [fields.name ?? "", fields.description ?? "", headings].join("\n");
}

/**
 * The folder of a target's repo a skill belongs in, from config.places: the one place whose `match` finds the skill, else
 * (none or several match) the place without `match`. Null for a target without places: its repo is not split.
 * @param {{ path: string, match?: string }[] | undefined} places
 */
export function placeOf(places, text) {
  if (!places) return null;
  const hits = places.filter((p) => p.match && new RegExp(p.match, "i").test(text));
  return (hits.length === 1 ? hits[0] : places.find((p) => !p.match)).path;
}

/**
 * @param {{ name?: string, description?: string }} fields frontmatter fields
 * @param {string} body skill body
 * @returns {{ target: string | null, method: "table" | "table-shared" | "needs-ai", matched: string[] }}
 *   one department matched: that department; two or more: the shared repo "common"; none: the AI decides.
 */
export function route(fields, body, routes) {
  const text = routeText(fields, body);
  const matched = [...new Set(routes.filter((r) => r.re.test(text)).map((r) => r.target))];
  if (matched.length === 1) return { target: matched[0], method: "table", matched };
  if (matched.length > 1) return { target: "common", method: "table-shared", matched };
  return { target: null, method: "needs-ai", matched };
}
