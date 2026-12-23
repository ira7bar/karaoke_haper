import "server-only";
import { supabase } from "./supabase";
import type { Report } from "./types";

const TABLE = "karaoke_reports";
const MAX_PER_HOUR = 20;
const LINK_SECONDS = 60 * 60;

const bucket = () => supabase().storage.from("karaoke-reports");

/** The form has no login, so cap what a flood can store and email. */
export async function tooManyReports(): Promise<boolean> {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count, error } = await supabase()
    .from(TABLE).select("id", { count: "exact" }).gte("created_at", since).limit(1);
  if (error) throw error;
  return (count ?? 0) >= MAX_PER_HOUR;
}

export async function saveReport(message: string, name: string | null, image: Buffer | null): Promise<void> {
  const id = crypto.randomUUID();
  const image_path = image && `${id}.jpg`;
  if (image && image_path) {
    const { error } = await bucket().upload(image_path, image, { contentType: "image/jpeg" });
    if (error) throw error;
  }
  const { error } = await supabase().from(TABLE).insert({ id, message, name, image_path });
  if (error) throw error;
}

export async function listReports(): Promise<Report[]> {
  const { data, error } = await supabase()
    .from(TABLE).select("id, created_at, message, name, image_path").order("created_at", { ascending: false }).limit(100);
  if (error) throw error;
  return Promise.all(
    data.map(async ({ image_path, ...report }) => {
      if (!image_path) return { ...report, image_url: null };
      const { data: link } = await bucket().createSignedUrl(image_path, LINK_SECONDS);
      return { ...report, image_url: link?.signedUrl ?? null };
    }),
  );
}

export async function deleteReport(id: string): Promise<void> {
  const { data, error } = await supabase().from(TABLE).delete().eq("id", id).select("image_path");
  if (error) throw error;
  const paths = data.flatMap((row) => row.image_path ?? []);
  if (paths.length === 0) return;
  const removed = await bucket().remove(paths);
  if (removed.error) console.warn(`[reports] could not delete ${paths}`, removed.error);
}

/** Best effort: the report is already saved, so a failed email is only logged. */
export async function emailReport(message: string, name: string | null, hasImage: boolean): Promise<void> {
  const key = process.env.RESEND_API_KEY?.trim();
  const to = process.env.NOTIFY_EMAIL?.trim();
  if (!key || !to) return console.info("[reports] email skipped; RESEND_API_KEY and NOTIFY_EMAIL are not both set");
  const site = process.env.SITE_URL?.trim() || "https://karaoke-haper.vercel.app";
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "קריוקי חאפר <onboarding@resend.dev>",
        to: [to],
        subject: "דיווח חדש מהאתר",
        text: `${message}\n\nשם: ${name ?? "לא צוין"}\n${hasImage ? "צורפה תמונה, אפשר לראות אותה בעמוד הניהול.\n" : ""}\n${site}/admin\n`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.warn(`[reports] email failed: ${response.status} ${(await response.text()).slice(0, 300)}`);
  } catch (cause) {
    console.warn("[reports] email failed", cause);
  }
}
