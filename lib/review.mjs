// Layer 4: one adversarial review turn for a batch of skills (OpenClaw agent without exec rights), plus the AI route
// for skills the routing table could not place. The review text is model output: it is parsed strictly, and anything
// missing, malformed or uncertain counts as a refusal.
import { randomBytes } from "node:crypto";

const MAX_REASONS = 3;
const MAX_REASON = 160;

/**
 * @param {string} template prompts/reviewer.md
 * @param {{ name: string, route: string, text: string, files?: { name: string, text: string }[],
 *   similar?: { name: string, where: string, score: number, kind?: string, description?: string }[] }[]} skills
 *   `files`: other files installed next to SKILL.md (the shipped LICENSE, NOTICE); `similar`: the duplicate check's
 *   closest skills (lib/dedup.mjs)
 * @param {string[]} targets allowed target ids
 * @param {Record<string, string>} departments what each target's staff needs (factory.json `departments`)
 * @returns {{ prompt: string, tag: string }}
 */
export function buildReviewPrompt(template, skills, targets, departments = {}) {
  // A per-run random tag: text inside a skill cannot know it, so it cannot close the block and speak as the factory,
  // nor open the similar-skills block that follows it with a list of its own.
  const tag = `skill-${randomBytes(6).toString("hex")}`;
  const untag = (s) => String(s).split(tag).join("[tag removed]");
  const line = (s, max) => untag(s).replace(/[\s<>`|]+/g, " ").trim().slice(0, max);
  const blocks = skills.map((s) => {
    const files = (s.files ?? []).map((f) => `\n\n[file ${line(f.name, 80)} installed next to SKILL.md]\n${untag(f.text)}`).join("");
    // Only skills that are installed somewhere count as duplicates; candidates not released yet are left out, or two of
    // them could refuse each other. Lists written before kinds existed are shown whole.
    const installed = (s.similar ?? []).filter((x) => (x.kind ?? "installed") === "installed");
    const similar = installed.length
      ? installed.map((x) => `- ${line(x.name, 80)} (${line(x.where, 160)}; score ${Number(x.score) || 0}): ${line(x.description ?? "", 300) || "no description"}`).join("\n")
      : "- none found";
    return `<${tag} name="${s.name}" route="${s.route}">\n${untag(s.text)}${files}\n</${tag}>\n<${tag}-similar for="${s.name}">\n${similar}\n</${tag}-similar>`;
  });
  const needs = targets.map((t) => `- "${t}": ${line(departments[t] ?? "", 400) || "no description"}`).join("\n");
  const prompt = template
    .replaceAll("{{TAG}}", tag)
    .replaceAll("{{TARGETS}}", targets.map((t) => `"${t}"`).join(", "))
    .replace("{{DEPARTMENTS}}", () => needs)
    .replace("{{SKILLS}}", () => blocks.join("\n\n")); // a function, so "$&" inside a skill stays literal
  return { prompt, tag };
}

// One line per skill. A line format instead of JSON: a model that puts an unescaped quote inside a reason breaks JSON
// for the whole batch, while here it can only spoil its own reason text.
// OpenClaw appends this notice when the model hit its output token limit.
const TRUNCATED_RE = /reply truncated at the model'?s output token limit/i;
const LINE_RE =/^\s*VERDICT\s+([a-z0-9][a-z0-9-]{1,63})\s*\|\s*(pass|fail)\s*\|\s*uncertain:\s*(yes|no)\s*\|\s*target:\s*([a-z0-9_-]*)\s*\|?(.*)$/i;

/**
 * @param {string} text reviewer reply
 * @param {string[]} names skill names that were sent
 * @param {string[]} targets allowed target ids
 * @returns {Map<string, { pass: boolean, target: string|null, reasons: string[], missing?: true }>} one entry per sent
 *   name; `missing` marks a skill the reply gave no verdict for (cut off, or a model or gateway failure): a refusal now,
 *   but not a judgement on the skill, so the factory reports it as an error the next run may retry.
 */
export function parseReview(text, names, targets) {
  const missing = TRUNCATED_RE.test(text) ? "reviewer reply cut off at the model output limit" : "reviewer gave no verdict";
  const verdicts = new Map(names.map((n) => [n, { pass: false, target: null, reasons: [missing], missing: true }]));
  const seen = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(LINE_RE);
    if (!m || !verdicts.has(m[1])) continue;
    const name = m[1];
    if (seen.has(name)) {
      verdicts.set(name, { pass: false, target: null, reasons: ["reviewer listed this skill twice"] });
      continue;
    }
    seen.add(name);
    const reasons = m[5].split(" ; ")
      .map((r) => r.replace(/[`|]+/g, " ").trim().slice(0, MAX_REASON))
      .filter(Boolean)
      .slice(0, MAX_REASONS);
    const target = targets.includes(m[4].toLowerCase()) ? m[4].toLowerCase() : null;
    verdicts.set(name, { pass: m[2].toLowerCase() === "pass" && m[3].toLowerCase() === "no", target, reasons });
  }
  return verdicts;
}
