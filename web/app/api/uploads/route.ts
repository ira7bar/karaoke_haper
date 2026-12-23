import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createAudioUpload } from "@/lib/audio-storage";
import { AUDIO_TYPES, audioExtension, MAX_AUDIO_MB } from "@/lib/audio-types";
import { fail, readJson, serverError } from "@/lib/http";

/** Step 1 of attaching audio. Step 2 uploads to the URL; step 3 sends the ID to /api/songs. */
export async function POST(request: Request) {
  const { filename, size } = await readJson(request);
  const extension = typeof filename === "string" ? audioExtension(filename) : null;
  if (!extension) return fail(400, `Choose an audio file: ${Object.keys(AUDIO_TYPES).join(", ")}.`);
  if (typeof size !== "number" || size <= 0) return fail(400, "That file is empty.");
  if (size > MAX_AUDIO_MB * 1024 * 1024) return fail(400, `Choose an audio file under ${MAX_AUDIO_MB} MB.`);

  try {
    const id = randomUUID();
    const url = await createAudioUpload(id, extension);
    return NextResponse.json({ id, url, contentType: AUDIO_TYPES[extension] }, { status: 201 });
  } catch (cause) {
    return serverError("POST /api/uploads", cause);
  }
}
