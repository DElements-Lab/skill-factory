// Stats of a TikTok caption draft: characters as the user sees them (Unicode code points, without the final
// newline), hashtags and mentions in order, and hashtags used more than once (case-insensitive).
export function captionStats(text) {
  const body = text.replace(/\r?\n$/, "");
  const hashtags = body.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  const mentions = body.match(/@[\p{L}\p{N}_.]+/gu) ?? [];
  const seen = new Map();
  for (const h of hashtags) seen.set(h.toLowerCase(), (seen.get(h.toLowerCase()) ?? 0) + 1);
  const repeated = [...seen].filter(([, n]) => n > 1).map(([h]) => h);
  return { characters: [...body].length, hashtags, mentions, repeated };
}
