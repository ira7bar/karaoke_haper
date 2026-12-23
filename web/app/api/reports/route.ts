import { NextResponse } from "next/server";
import { fail, readJson, serverError } from "@/lib/http";
import { emailReport, saveReport, tooManyReports } from "@/lib/reports";

const MAX_MESSAGE = 2000;
const MAX_NAME = 80;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** The browser always sends a JPEG as base64; see shrinkImage. Returns undefined if it is anything else. */
function readImage(value: unknown): Buffer | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > MAX_IMAGE_BYTES * 1.4) return undefined;
  const image = Buffer.from(value, "base64");
  const isJpeg = image.length > 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
  return isJpeg ? image : undefined;
}

export async function POST(request: Request) {
  const body = await readJson(request);
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const image = readImage(body.image);
  if (!message) return fail(400, "צריך לכתוב משהו.");
  if (message.length > MAX_MESSAGE) return fail(400, `הטקסט ארוך מדי (עד ${MAX_MESSAGE} תווים).`);
  if (name.length > MAX_NAME) return fail(400, `השם ארוך מדי (עד ${MAX_NAME} תווים).`);
  if (image === undefined) return fail(400, "אי אפשר לקרוא את התמונה. כדאי לנסות תמונה אחרת.");

  try {
    if (await tooManyReports()) return fail(429, "התקבלו הרבה דיווחים בשעה האחרונה. כדאי לנסות שוב מאוחר יותר.");
    await saveReport(message, name || null, image);
    await emailReport(message, name || null, !!image);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (cause) {
    return serverError("POST /api/reports", cause);
  }
}
