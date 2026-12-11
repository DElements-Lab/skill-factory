// Knowledge files the company keeps on Drive, cut into pages. Three shapes are known (measured on the folder, 12/2026):
//   crawl       pages of one site: "# <title>", then "##### Published sitemap metadata" and "##### Page metadata" (JSON
//               blocks between ~~~), then "##### Page content" and the page itself, which may hold its own "#" headings
//   transcripts "## Source <n>: <title>" sections with "- Source: <url>" and "#### Transcript", one line up to 40,000 characters
//   plain       anything else: one page, the whole file
import { createHash } from "node:crypto";
import { docParts } from "./docs.mjs";

const CRAWL_MARK = "##### Published sitemap metadata";
const CONTENT_MARK = "##### Page content";
const SOURCE_RE = /^## Source \d+: */;
const META_LINE_RE = /^(- (Source|Channel|Transcript|Retrieved)\b.*|#{3,4} .*|---)$/;
const WRAP = 300;

export const clock = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((x) => String(x).padStart(2, "0")).join(":");

/** Long lines (transcripts) cut at spaces: a step quotes a line, so a line must stay short enough to point at. */
export function wrapLine(line, max = WRAP) {
  const out = [];
  let rest = line;
  while (rest.length > max) {
    const space = rest.lastIndexOf(" ", max);
    const at = space > 0 ? space : max;
    out.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  return [...out, rest];
}

/**
 * @param {string} text the file, or its first part
 * @param {{ cut: boolean }} o `cut`: the text ends before the file does, so its last page is incomplete and left out
 * @returns {{ format: "crawl"|"transcripts"|"plain", pages: { title: string, url: string|null, text: string }[] }}
 */
export function knowledgePages(text, { cut }) {
  const lines = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  if (cut) lines.pop(); // half a line
  const starts = [];
  let format = "plain";
  lines.forEach((l, i) => {
    if (l.trimEnd() !== CRAWL_MARK) return;
    // The page's title is the nearest line above the mark that holds text.
    let t = i - 1;
    while (t >= 0 && !lines[t].trim()) t--;
    if (t >= 0 && lines[t].startsWith("# ")) starts.push(t);
  });
  if (starts.length) format = "crawl";
  else {
    lines.forEach((l, i) => {
      if (SOURCE_RE.test(l)) starts.push(i);
    });
    if (starts.length) format = "transcripts";
  }
  if (format === "plain") {
    return { format, pages: [{ title: lines.find((l) => l.startsWith("# "))?.slice(2).trim() ?? "", url: null, text: lines.join("\n") }] };
  }
  const spans = starts.map((from, i) => ({ from, to: starts[i + 1] ?? lines.length }));
  if (cut) spans.pop();
  const pages = spans.map(({ from, to }) => {
    const page = lines.slice(from, to);
    if (format === "crawl") {
      const body = page.findIndex((l) => l.trimEnd() === CONTENT_MARK);
      const url = page.slice(0, Math.max(0, body)).map((l) => l.match(/^\s*"url": "([^"]+)"/)?.[1]).find(Boolean) ?? null;
      return { title: page[0].slice(2).trim(), url, text: body < 0 ? "" : page.slice(body + 1).join("\n") };
    }
    return { title: page[0].replace(SOURCE_RE, "").trim(), url: page.map((l) => l.match(/^- Source: (\S+)/)?.[1]).find(Boolean) ?? null,
      text: page.slice(1).filter((l) => !META_LINE_RE.test(l)).join("\n") };
  });
  return { format, pages };
}

/** Lower-case letters, digits and "-": file names hold Vietnamese, spaces and dots, a document key must not. */
export const plainName = (s) => String(s).normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "file";

/**
 * The parts of one knowledge file as draft-skills records (like lib/docs.mjs docRecord). The key names the source, the
 * file and the page's address, not its place in the file, so a new crawl of the same site drafts no page twice.
 * @param {{ source: string, name: string, version: string, target: string, text: string, cut: boolean, maxChars: number, minChars: number }} o
 */
export function knowledgeRecords({ source, name, version, target, text, cut, maxChars, minChars }) {
  const file = plainName(name.replace(/\.md$/i, ""));
  const { format, pages } = knowledgePages(text, { cut });
  const seen = new Set();
  const records = [];
  for (const { title, url, text: body } of pages) {
    const id = createHash("sha256").update(url ?? `title ${title}`).digest("hex").slice(0, 12);
    if (seen.has(id)) continue;
    seen.add(id);
    const parts = docParts(body.split("\n").flatMap((l) => wrapLine(l)).join("\n"), { maxChars, minChars });
    parts.forEach((lines, i) => {
      const path = `${file}/${id}.md`;
      const transcript = lines.map((line, n) => ({ at: clock(n + 1), seconds: n + 1, text: line }));
      records.push({
        videoId: null, issue: null, project: null, doc: `drive/${source}:${path}#${i + 1}`,
        title: `${name}: ${title || "page"}${parts.length > 1 ? ` (part ${i + 1} of ${parts.length})` : ""}`, creator: name, language: "unknown",
        transcript, transcriptChars: transcript.reduce((n, l) => n + l.text.length, 0),
        repo: `drive/${source}`, path, part: i + 1, commit: version, target, knowledge: name, page: { title, url },
      });
    });
  }
  return { format, pages: pages.length, records };
}
