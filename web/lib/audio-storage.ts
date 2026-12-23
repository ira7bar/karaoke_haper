import "server-only";
import { AUDIO_TYPES } from "./audio-types";
import { supabase } from "./supabase";

// The worker looks for <song id>.<extension> in this private bucket.
const bucket = () => supabase().storage.from(process.env.SUPABASE_AUDIO_BUCKET?.trim() || "karaoke-audio");

/** A one-time URL that lets the browser upload this one file straight to storage. */
export async function createAudioUpload(id: string, extension: string): Promise<string> {
  const { data, error } = await bucket().createSignedUploadUrl(`${id}.${extension}`);
  if (error) throw error;
  return data.signedUrl;
}

export async function findAudio(id: string): Promise<string[]> {
  const { data, error } = await bucket().list("", { search: id });
  if (error) throw error;
  const names = Object.keys(AUDIO_TYPES).map((extension) => `${id}.${extension}`);
  return data.map((file) => file.name).filter((name) => names.includes(name));
}

/** Free the space once a song can no longer be retried. Failing to do so is harmless. */
export async function deleteAudio(id: string): Promise<void> {
  try {
    const names = await findAudio(id);
    if (names.length === 0) return;
    const { error } = await bucket().remove(names);
    if (error) throw error;
    console.info(`[audio] deleted ${names.join(", ")}`);
  } catch (cause) {
    console.warn(`[audio] could not delete the audio of ${id}`, cause);
  }
}
