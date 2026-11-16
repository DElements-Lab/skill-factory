// Records of the Facebook saved-video library (a Markdown export on Drive): one block per "Video record: <id>" line,
// with "• Field: value" lines, an analysis and sometimes a full transcript. Script only: no AI reads the library here.
import { githubRepos, normalise, sha256 } from "./skillfile.mjs";

const RECORD_RE = /^\W*Video record:\s*(\d{5,25})/gm;
/** A video ID as RECORD_RE reads it. */
export const VIDEO_RE = /^\d{5,25}$/;
const FIELD_RE = /^\W*(Creator|Duration|Content language|Analysis status):\s*(.+?)\s*$/gm;
const TITLE_RE = /^#\s+(.+?)\s*$/m;
const TRANSCRIPT_HEAD_RE = /^\W*Full transcript\W*$/m;
const TIMESTAMP_LINE_RE = /^\W*\[\d\d:\d\d:\d\d/;
// After unescaping: "[00:01:02] words", "[00:01:02.345] words" or "[00:01:02 --> 00:01:05] words", maybe after a bullet.
const TRANSCRIPT_LINE_RE = /^\W*\[(\d\d):([0-5]\d):([0-5]\d)[^\]\n]{0,40}\](.*)$/;

/** Undo Markdown backslash escapes ("https\://www\.x", "AI \- News") so names and links read as written. */
export const unescapeMarkdown = (s) => s.replace(/\\([\\`*_{}[\]()#+\-.!:~|<>])/g, "$1");

/** "00:02:56.433" -> 176.433; anything unreadable -> 0. */
export function seconds(duration) {
  const parts = String(duration ?? "").trim().split(":").map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
  return parts.reduce((total, n) => total * 60 + n, 0);
}

/**
 * Timed lines of a record's "Full transcript" section, to the second. Lines without text are dropped.
 * @param {string} block one record, NFKC
 * @returns {{ at: string, seconds: number, text: string }[]}
 */
export function transcriptLines(block) {
  const head = block.search(TRANSCRIPT_HEAD_RE);
  if (head < 0) return [];
  const lines = [];
  for (const raw of block.slice(head).split("\n")) {
    if (!TIMESTAMP_LINE_RE.test(raw)) continue;
    const m = unescapeMarkdown(raw).match(TRANSCRIPT_LINE_RE);
    const text = m?.[4].trim(); // trimmed here, not in the pattern: a lazy group before \s*$ is quadratic on long spaces
    if (!text) continue;
    const at = `${m[1]}:${m[2]}:${m[3]}`;
    lines.push({ at, seconds: seconds(at), text });
  }
  return lines;
}

/**
 * @param {string} text the library as read from Drive
 * @param {{ longSeconds: number, longTranscriptChars: number }} opts what makes a record without a repository "long"
 * @returns {{ records: { videoId: string, title: string, creator: string, seconds: number, language: string,
 *   transcriptChars: number, transcript: ReturnType<typeof transcriptLines>, repos: string[],
 *   bucket: "repo"|"long"|"short", sha256: string }[], duplicateIds: string[] }}
 *   bucket "repo": links at least one GitHub repository; "long": no repository but a real transcript; "short": the rest.
 */
export function parseLibrary(text, { longSeconds, longTranscriptChars }) {
  const clean = normalise(text);
  const starts = [...clean.matchAll(RECORD_RE)];
  const records = [];
  const seen = new Set();
  const duplicateIds = [];
  for (const [i, m] of starts.entries()) {
    const block = clean.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : clean.length);
    const videoId = m[1];
    if (seen.has(videoId)) {
      duplicateIds.push(videoId);
      continue;
    }
    seen.add(videoId);
    const plain = unescapeMarkdown(block);
    const fields = Object.fromEntries([...plain.matchAll(FIELD_RE)].map((f) => [f[1], f[2]]));
    const head = block.search(TRANSCRIPT_HEAD_RE);
    const transcriptChars = head < 0 ? 0 : block.slice(head).split("\n").filter((l) => TIMESTAMP_LINE_RE.test(l))
      .reduce((n, l) => n + l.trim().length, 0);
    const repos = githubRepos(plain);
    const secs = seconds(fields.Duration);
    const bucket = repos.length ? "repo" : secs >= longSeconds && transcriptChars >= longTranscriptChars ? "long" : "short";
    records.push({
      videoId, title: (plain.match(TITLE_RE)?.[1] ?? "").slice(0, 200), creator: (fields.Creator ?? "").slice(0, 120),
      seconds: secs, language: (fields["Content language"] ?? "").slice(0, 10), transcriptChars, transcript: transcriptLines(block), repos,
      bucket, sha256: sha256(block),
    });
  }
  return { records, duplicateIds };
}

/** Repository slug -> video IDs that link it, in first-seen order. */
export function reposByVideo(records) {
  const map = new Map();
  for (const r of records) for (const repo of r.repos) map.set(repo, [...(map.get(repo) ?? []), r.videoId]);
  return map;
}
