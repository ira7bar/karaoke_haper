import { NextResponse } from "next/server";
import { findLyrics } from "@/lib/find-lyrics";
import { fail, readJson } from "@/lib/http";
import { canonicalShironetUrl } from "@/lib/shironet";

/** Look up a song's lyrics so the visitor can check them before adding the song. */
export async function POST(request: Request) {
  const body = await readJson(request);
  const query = typeof body.query === "string" ? body.query.trim().slice(0, 200) : "";
  const pasted = typeof body.link === "string" ? body.link.trim() : "";
  const link = pasted ? canonicalShironetUrl(pasted) : null;
  if (pasted && !link) return fail(400, "קישור המילים הוא לא לדף של שיר בשירונט.");
  if (!query && !link) return fail(400, "צריך להזין מבצע ושם שיר.");

  try {
    const found = await findLyrics(query, link);
    if (!found) return fail(404, "לא מצאנו את המילים. אפשר להוסיף קישור לשירונט, או להדביק אותן כאן.");
    return NextResponse.json({ lyrics: found.lyrics, link: canonicalShironetUrl(found.url) });
  } catch (cause) {
    console.warn("[POST /api/lyrics]", cause);
    return fail(502, "שירונט לא זמין כרגע. אפשר להדביק את המילים, או להשאיר ריק וננסה שוב כשנכין את השיר.");
  }
}
