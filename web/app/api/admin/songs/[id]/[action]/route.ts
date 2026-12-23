import { NextResponse } from "next/server";
import { deleteAudio } from "@/lib/audio-storage";
import { isAdmin } from "@/lib/auth";
import { GitHubError, startWorker } from "@/lib/github";
import { fail, serverError } from "@/lib/http";
import { REQUEUE } from "@/lib/queue";
import { supabase } from "@/lib/supabase";
import type { Status } from "@/lib/types";
import { makeVideoPublic, YouTubeError } from "@/lib/youtube";

type Action = { from: Status[]; changes: Record<string, unknown> };

const ACTIONS: Record<string, Action> = {
  approve: { from: ["uploaded_private"], changes: { status: "approved", error_message: null } },
  reject: { from: ["uploaded_private", "failed"], changes: { status: "rejected" } },
  retry: { from: ["uploaded_private", "failed"], changes: REQUEUE },
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function POST(_request: Request, { params }: { params: Promise<{ id: string; action: string }> }) {
  const { id, action } = await params;
  try {
    if (!(await isAdmin())) return fail(401, "Sign in first.");
    if (!UUID.test(id) || !Object.hasOwn(ACTIONS, action)) return fail(404, "Not found.");
    const { from, changes } = ACTIONS[action];

    if (action === "approve") {
      const { data: song, error } = await supabase()
        .from("karaoke_songs")
        .select("status, youtube_video_id, lyrics_text")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      if (song?.status !== "uploaded_private" || !song.youtube_video_id) {
        return fail(409, "This song is no longer waiting for approval. Refresh the list.");
      }
      if (!song.lyrics_text?.trim()) return fail(409, "This video has no lyrics, so it cannot be published. Press Edit to add them.");
      await makeVideoPublic(song.youtube_video_id);
    }

    // The status filter means a stale page cannot overwrite a newer state.
    const { data, error } = await supabase()
      .from("karaoke_songs")
      .update(changes)
      .eq("id", id)
      .in("status", from)
      .select("id");
    if (error) throw error;
    if (data.length === 0) return fail(409, "This song has already changed. Refresh the list.");

    console.info(`[admin] ${action} ${id}`);
    if (action === "retry") await startWorker();
    else await deleteAudio(id);
    return NextResponse.json({ ok: true });
  } catch (cause) {
    if (cause instanceof GitHubError) return fail(502, `The song is back in the queue. ${cause.message}`);
    if (cause instanceof YouTubeError) {
      console.error(`[admin] ${action} ${id}:`, cause.message);
      return fail(502, cause.message);
    }
    return serverError(`admin ${action} ${id}`, cause);
  }
}
