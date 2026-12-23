/** Audio files people may attach, by extension. Must match AUDIO_EXTENSIONS in worker/karaoke/db.py. */
export const AUDIO_TYPES: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  flac: "audio/flac",
  ogg: "audio/ogg",
  opus: "audio/ogg",
};

export const MAX_AUDIO_MB = 50;

export function audioExtension(filename: string): string | null {
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  return Object.hasOwn(AUDIO_TYPES, extension) ? extension : null;
}
