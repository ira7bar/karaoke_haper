import "server-only";
import * as cheerio from "cheerio";

// The same lookup as worker/karaoke/lyrics.py, so visitors can check the words first.
const SHIRONET = "https://shironet.mako.co.il";
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36",
  "Accept-Language": "he-IL,he;q=0.9,en;q=0.5",
};

/** Words without niqqud or punctuation, for loose comparison. */
function words(text: string): Set<string> {
  const plain = text.normalize("NFKD").replace(/[\p{M}'"׳״]/gu, "").toLowerCase();
  return new Set(plain.match(/[\p{L}\p{N}_]+/gu) ?? []);
}

const sameWords = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((word) => b.has(word));

/** "Artist - Song (Official Video)" -> its two parts, like split_title in the worker. */
function splitName(raw: string): { title: string; artist: string | null } {
  const cleaned = raw.replace(/[([][^)\]]*(official|video|audio|lyric|clip|קליפ|רשמי|מילים|אודיו)[^)\]]*[)\]]/gi, "").trim();
  const parts = cleaned.split(/\s+[-–—|]\s+/);
  return parts.length >= 2 && parts[0] && parts[1]
    ? { title: parts[1].trim(), artist: parts[0].trim() }
    : { title: cleaned || raw, artist: null };
}

async function getPage(url: string): Promise<string> {
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12_000), cache: "no-store" });
  if (!response.ok) throw new Error(`Shironet returned ${response.status}`);
  if (!response.url.startsWith(SHIRONET)) throw new Error("Shironet answered with a bot check");
  return response.text();
}

/** The search result with exactly this title, and this artist when several share it. */
function findSongUrl(html: string, title: string, artist: string | null): string | null {
  const $ = cheerio.load(html);
  const wanted = words(title);
  const singers = words(artist ?? "");
  const matches: string[] = [];
  for (const link of $('a.search_link_name_big[href*="wrkid="]').toArray()) {
    if (!sameWords(words($(link).text()), wanted)) continue;
    const url = new URL($(link).attr("href")!, SHIRONET).href;
    if ([...words($(link).nextAll("a").first().text())].some((word) => singers.has(word))) return url;
    matches.push(url);
  }
  return matches.length === 1 ? matches[0] : null;
}

function extractLyrics(html: string): string | null {
  const $ = cheerio.load(html);
  const node = $('[itemprop="Lyrics"], .artist_lyrics_text').first();
  // Source newlines are only formatting; the real line breaks are <br> tags.
  node.find("*").addBack().contents().each((_, child) => {
    if (child.type === "text") child.data = child.data.replace(/\s+/g, " ");
  });
  node.find("br").replaceWith("\n");
  const lines = node.text().split("\n").map((line) => line.trim());
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() || null;
}

/** Look a song up by its Shironet link, or else by "artist - song". Null means no clear match. */
export async function findLyrics(name: string, link: string | null): Promise<{ lyrics: string; url: string } | null> {
  let url = link;
  if (!url) {
    const { title, artist } = splitName(name);
    // Search by title only: Shironet finds nothing when the artist is added.
    url = findSongUrl(await getPage(`${SHIRONET}/searchSongs?${new URLSearchParams({ q: title })}`), title, artist);
  }
  if (!url) return null;
  const lyrics = extractLyrics(await getPage(url));
  return lyrics ? { lyrics, url } : null;
}
