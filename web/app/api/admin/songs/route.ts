import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { fail, serverError } from "@/lib/http";
import { supabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const ADMIN_COLUMNS =
  "id, created_at, query_text, title, artist, language, status, youtube_url, source_url, attempts, locked_by, updated_at, " +
  "lyrics_text, lyrics_source, youtube_video_id, preview_image_url, error_message";

export async function GET() {
  try {
    if (!(await isAdmin())) return fail(401, "Sign in first.");
    const { data, error } = await supabase()
      .from("karaoke_songs")
      .select(ADMIN_COLUMNS)
      .in("status", ["pending", "processing", "uploaded_private", "failed"])
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) throw error;
    return NextResponse.json({ songs: data });
  } catch (cause) {
    return serverError("GET /api/admin/songs", cause);
  }
}
