import { NextResponse } from "next/server";
import { findAudio } from "@/lib/audio-storage";
import { fail, readJson, serverError } from "@/lib/http";
import { supabase } from "@/lib/supabase";
import { canonicalShironetUrl } from "@/lib/shironet";
import type { PublicSong } from "@/lib/types";
import { canonicalYouTubeUrl } from "@/lib/youtube";

export const dynamic = "force-dynamic";

const PUBLIC_COLUMNS = "id, created_at, query_text, title, artist, language, status, youtube_url";
const LANGUAGES = ["he", "en", "other"];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_QUERY = 200;
const MAX_LYRICS = 10_000;

export async function GET() {
  try {
    const { data, error } = await supabase()
      .from("karaoke_songs")
      .select(PUBLIC_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(100)
      .returns<PublicSong[]>();
    if (error) throw error;
    // Until it is approved the video is private, so the link would not open for anyone.
    const songs = data.map((song) => (song.status === "approved" ? song : { ...song, youtube_url: null }));
    return NextResponse.json({ songs });
  } catch (cause) {
    return serverError("GET /api/songs", cause);
  }
}

export async function POST(request: Request) {
  const body = await readJson(request);
  const query = typeof body.query === "string" ? body.query.trim() : "";
  const lyrics = typeof body.lyrics === "string" ? body.lyrics.trim() : "";
  const lyricsLink = typeof body.lyricsLink === "string" ? body.lyricsLink.trim() : "";
  const language = String(body.language);

  if (!query) return fail(400, "Enter a song name or a YouTube link.");
  if (query.length > MAX_QUERY) return fail(400, `Keep the song name under ${MAX_QUERY} characters.`);
  if (!LANGUAGES.includes(language)) return fail(400, "Choose a language.");
  if (lyrics.length > MAX_LYRICS) return fail(400, `Keep the lyrics under ${MAX_LYRICS} characters.`);

  const looksLikeLink = /^(https?:\/\/|www\.)|youtube\.com\/|youtu\.be\//i.test(query);
  const sourceUrl = looksLikeLink ? canonicalYouTubeUrl(query) : null;
  if (looksLikeLink && !sourceUrl) return fail(400, "That link is not a YouTube video. Check it and try again.");

  const lyricsUrl = lyricsLink ? canonicalShironetUrl(lyricsLink) : null;
  if (lyricsLink && !lyricsUrl) return fail(400, "That lyrics link is not a Shironet song page. Check it and try again.");

  const audioId = body.audioId ?? null;
  if (audioId !== null && !(typeof audioId === "string" && UUID.test(audioId))) return fail(400, "Attach the audio again.");

  try {
    // Queue only after the upload has finished, so the worker never sees half a file.
    if (audioId && (await findAudio(audioId)).length === 0) return fail(400, "The audio did not arrive. Try again.");

    const { data, error } = await supabase()
      .from("karaoke_songs")
      .insert({
        ...(audioId ? { id: audioId } : {}), // the worker finds the file by the song's ID
        query_text: query,
        source_url: sourceUrl,
        language,
        lyrics_text: lyrics || null,
        lyrics_source: lyricsUrl, // the worker opens this page instead of searching
      })
      .select("id")
      .single();
    if (error) throw error;
    console.info(`[POST /api/songs] queued ${data.id}`);
    return NextResponse.json({ id: data.id }, { status: 201 });
  } catch (cause) {
    return serverError("POST /api/songs", cause);
  }
}
