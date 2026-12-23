import { NextResponse } from "next/server";
import { findAudio } from "@/lib/audio-storage";
import { startWorker } from "@/lib/github";
import { fail, readJson, serverError } from "@/lib/http";
import { SELECTED } from "@/lib/queue";
import { supabase } from "@/lib/supabase";
import { canonicalShironetUrl } from "@/lib/shironet";
import type { PublicSong } from "@/lib/types";

export const dynamic = "force-dynamic";

const PUBLIC_COLUMNS = "id, created_at, query_text, title, artist, language, status, youtube_url";
const LANGUAGES = ["he", "en", "other"];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_QUERY = 200;
const MAX_LYRICS = 10_000;

/** Tells the worker what to do; see get_lyrics in worker/karaoke/lyrics.py. */
function lyricsSource(lyrics: string, link: string | null, language: string): string | null {
  if (!lyrics) return link; // open this page, or search
  if (link) return `edited ${link}`; // keep these words, and take the credits from the page
  return language === "he" ? "edited" : "manual";
}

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

  if (!query) return fail(400, "צריך להזין מבצע ושם שיר.");
  if (query.length > MAX_QUERY) return fail(400, `שם השיר ארוך מדי (עד ${MAX_QUERY} תווים).`);
  if (!LANGUAGES.includes(language)) return fail(400, "צריך לבחור שפה.");
  if (lyrics.length > MAX_LYRICS) return fail(400, `המילים ארוכות מדי (עד ${MAX_LYRICS} תווים).`);

  // YouTube blocks downloads from the worker, so a link is no use without the file.
  if (/^(https?:\/\/|www\.)|youtube\.com\/|youtu\.be\//i.test(query)) {
    return fail(400, "אי אפשר להוסיף שיר מקישור. צריך לכתוב מבצע ושם שיר, ולצרף קובץ.");
  }

  const lyricsUrl = lyricsLink ? canonicalShironetUrl(lyricsLink) : null;
  if (lyricsLink && !lyricsUrl) return fail(400, "קישור המילים הוא לא לדף של שיר בשירונט.");

  // The worker only searches for Hebrew songs, and does not make a video without lyrics.
  if (language !== "he" && !lyrics && !lyricsUrl) return fail(400, "בשירים שלא בעברית צריך להדביק את המילים.");

  const audioId = body.audioId;
  if (typeof audioId !== "string" || !UUID.test(audioId)) return fail(400, "צריך לצרף קובץ שמע.");

  try {
    // Queue only after the upload has finished, so the worker never sees half a file.
    if ((await findAudio(audioId)).length === 0) return fail(400, "הקובץ לא הגיע. כדאי לנסות שוב.");

    const { data, error } = await supabase()
      .from("karaoke_songs")
      .insert({
        id: audioId, // the worker finds the file by the song's ID
        query_text: query,
        language,
        lyrics_text: lyrics || null,
        lyrics_source: lyricsSource(lyrics, lyricsUrl, language),
        locked_by: SELECTED,
      })
      .select("id")
      .single();
    if (error) throw error;
    console.info(`[POST /api/songs] queued ${data.id}`);

    try {
      await startWorker();
    } catch (cause) {
      // The song is safely in the queue, so only the admin needs to know: it waits there for Make.
      console.error("[POST /api/songs] could not start the worker", cause);
      await supabase().from("karaoke_songs").update({ locked_by: null }).eq("id", data.id).eq("status", "pending");
    }
    return NextResponse.json({ id: data.id }, { status: 201 });
  } catch (cause) {
    return serverError("POST /api/songs", cause);
  }
}
