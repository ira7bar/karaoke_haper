import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { GitHubError, startWorker } from "@/lib/github";
import { fail, readJson, serverError } from "@/lib/http";
import { REQUEUE, SELECTED } from "@/lib/queue";
import { supabase } from "@/lib/supabase";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_NAME = 200;
const MAX_LYRICS = 10_000;

/**
 * What to put in lyrics_source, which tells the worker how to treat the lyrics.
 * "edited" (plus the submitted link, if any) keeps the text but still looks up the credits.
 */
function lyricsSource(current: string | null, hasLyrics: boolean): string | null {
  const link = current?.match(/https:\/\/\S+/)?.[0] ?? null;
  if (!hasLyrics) return link; // search again, or open the link again
  if (link) return `edited ${link}`;
  return current === "shironet" || current === "edited" ? "edited" : "manual";
}

/** Save the title, artist and lyrics. A song that was already made is made again. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    if (!(await isAdmin())) return fail(401, "Sign in first.");
    if (!UUID.test(id)) return fail(404, "Not found.");
    const body = await readJson(request);
    const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
    const title = text(body.title);
    const artist = text(body.artist);
    const lyrics = text(body.lyrics);
    if (!title) return fail(400, "Enter a title.");
    if (title.length > MAX_NAME || artist.length > MAX_NAME) return fail(400, `Keep the title and artist under ${MAX_NAME} characters.`);
    if (lyrics.length > MAX_LYRICS) return fail(400, `Keep the lyrics under ${MAX_LYRICS} characters.`);

    const songs = () => supabase().from("karaoke_songs");
    const { data: song, error } = await songs().select("status, lyrics_source").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!song || !["pending", "uploaded_private", "failed"].includes(song.status)) {
      return fail(409, "This song can no longer be edited. Refresh the list.");
    }

    const remake = song.status !== "pending";
    const { data, error: saveError } = await songs()
      .update({
        title,
        artist: artist || null,
        lyrics_text: lyrics || null,
        lyrics_source: lyricsSource(song.lyrics_source, !!lyrics),
        ...(remake ? { ...REQUEUE, locked_by: SELECTED } : {}),
      })
      .eq("id", id)
      .eq("status", song.status) // a stale page cannot overwrite a newer state
      .select("id");
    if (saveError) throw saveError;
    if (data.length === 0) return fail(409, "This song has already changed. Refresh the list.");
    console.info(`[admin] edited ${id}${remake ? ", making it again" : ""}`);

    if (remake) await startWorker();
    return NextResponse.json({ ok: true });
  } catch (cause) {
    if (cause instanceof GitHubError) return fail(502, `Saved, and the song is back in the queue. ${cause.message}`);
    return serverError(`admin edit ${id}`, cause);
  }
}
