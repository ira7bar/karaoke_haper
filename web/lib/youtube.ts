import "server-only";
import { requireEnv } from "./env";

const VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";

/** An error whose message is safe and useful to show to the admin. */
export class YouTubeError extends Error {}

/** Turn a pasted link into a plain watch URL. Returns null if it is not a YouTube video. */
export function canonicalYouTubeUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined;
  if (url.hostname === "youtu.be") {
    id = parts[0];
  } else if (/^((www|m|music)\.)?youtube\.com$/.test(url.hostname)) {
    id = parts[0] === "watch" ? url.searchParams.get("v") : /^(shorts|live|embed)$/.test(parts[0] ?? "") ? parts[1] : null;
  }
  return id && /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
}

function parseEnvJson(name: string): Record<string, any> {
  try {
    return JSON.parse(requireEnv(name));
  } catch (cause) {
    console.error(`[youtube] ${name}`, cause instanceof SyntaxError ? "is not valid JSON" : cause);
    throw new YouTubeError(`${name} is missing or is not valid JSON.`);
  }
}

async function getAccessToken(): Promise<string> {
  const token = parseEnvJson("YT_TOKEN_JSON");
  let { client_id, client_secret } = token;
  if (!client_id || !client_secret) {
    const secrets = parseEnvJson("YT_CLIENT_SECRETS_JSON");
    ({ client_id, client_secret } = secrets.installed ?? secrets.web ?? {});
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: token.refresh_token ?? "",
      client_id: client_id ?? "",
      client_secret: client_secret ?? "",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new YouTubeError(`YouTube sign-in failed (${data.error}). Create a new token, as the README describes.`);
  }
  return data.access_token;
}

async function callVideos(accessToken: string, query: string, init: RequestInit = {}) {
  const response = await fetch(`${VIDEOS_URL}?${query}`, {
    ...init,
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new YouTubeError(`YouTube refused the change: ${data.error?.message ?? response.status}`);
  }
  return data;
}

export async function makeVideoPublic(videoId: string): Promise<void> {
  const accessToken = await getAccessToken();
  const found = await callVideos(accessToken, `part=status&id=${encodeURIComponent(videoId)}`);
  const current = found.items?.[0]?.status;
  if (!current) throw new YouTubeError("The video no longer exists on this YouTube channel.");
  if (current.privacyStatus === "public") return;

  // An update replaces the whole status part, so send back the settings to keep.
  const updated = await callVideos(accessToken, "part=status", {
    method: "PUT",
    body: JSON.stringify({
      id: videoId,
      status: {
        privacyStatus: "public",
        license: current.license,
        embeddable: current.embeddable,
        publicStatsViewable: current.publicStatsViewable,
        selfDeclaredMadeForKids: current.selfDeclaredMadeForKids ?? false,
      },
    }),
  });
  if (updated.status?.privacyStatus !== "public") {
    throw new YouTubeError(
      "YouTube kept the video private. Your Google Cloud project probably has not passed YouTube's API audit; see the README.",
    );
  }
}
