import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { GitHubError, startWorker } from "@/lib/github";
import { fail, readJson, serverError } from "@/lib/http";
import { supabase } from "@/lib/supabase";

// The worker makes pending songs with this in locked_by first. Marking the rows, instead of
// naming them in the run, means quick presses are never lost: GitHub queues only one run.
const SELECTED = "selected";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Make one waiting song ({ id }), or all of them ({}). */
export async function POST(request: Request) {
  try {
    if (!(await isAdmin())) return fail(401, "Sign in first.");
    const { id } = await readJson(request);
    if (id !== undefined && (typeof id !== "string" || !UUID.test(id))) return fail(404, "Not found.");

    let mark = supabase().from("karaoke_songs").update({ locked_by: SELECTED }).eq("status", "pending");
    if (id) mark = mark.eq("id", id);
    const { data, error } = await mark.select("id");
    if (error) throw error;
    if (data.length === 0) return fail(409, "This song is no longer waiting. Refresh the list.");

    try {
      await startWorker();
    } catch (cause) {
      const ids = data.map((song) => song.id);
      await supabase().from("karaoke_songs").update({ locked_by: null }).eq("status", "pending").in("id", ids);
      throw cause;
    }
    console.info(`[admin] worker started for ${data.length} song(s)`);
    return NextResponse.json({ ok: true });
  } catch (cause) {
    if (cause instanceof GitHubError) return fail(502, cause.message);
    return serverError("POST /api/admin/run", cause);
  }
}
