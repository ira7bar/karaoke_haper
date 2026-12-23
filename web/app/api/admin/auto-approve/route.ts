import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { fail, readJson } from "@/lib/http";
import { supabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/** It ends by itself, so it is not left on by accident after a party. */
const HOURS = 12;

const settings = () => supabase().from("karaoke_settings");

function failed(cause: unknown) {
  console.error("[auto-approve]", cause);
  return fail(500, "Auto-approve is not available. Has supabase/migrations/003_settings.sql been run?");
}

export async function GET() {
  try {
    if (!(await isAdmin())) return fail(401, "Sign in first.");
    const { data, error } = await settings().select("auto_approve_until").eq("id", 1).single();
    if (error) throw error;
    const until: string | null = data.auto_approve_until;
    return NextResponse.json({ until: until && Date.parse(until) > Date.now() ? until : null });
  } catch (cause) {
    return failed(cause);
  }
}

export async function POST(request: Request) {
  try {
    if (!(await isAdmin())) return fail(401, "Sign in first.");
    const { on } = await readJson(request);
    if (typeof on !== "boolean") return fail(400, "Send on: true or false.");
    const until = on ? new Date(Date.now() + HOURS * 60 * 60 * 1000).toISOString() : null;
    const { data, error } = await settings().update({ auto_approve_until: until }).eq("id", 1).select("id");
    if (error) throw error;
    if (data.length === 0) throw new Error("karaoke_settings has no row");
    console.info(`[admin] auto-approve ${until ? `on until ${until}` : "off"}`);
    return NextResponse.json({ until });
  } catch (cause) {
    return failed(cause);
  }
}
