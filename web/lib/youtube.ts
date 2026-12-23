import "server-only";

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
  // Pasting through a phone or a notes app often turns straight quotes into curly ones.
  const value = (process.env[name] ?? "").trim().replace(/[\u201c\u201d\u201e\u05f4]/g, '"');
  if (!value) throw new YouTubeError(`${name} is not set on this deployment. Add it in Vercel for Production, then redeploy.`);
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    // Fall through: it may be the bare token.
  }
  const refreshToken = name === "YT_TOKEN_JSON" && value.match(/1\/\/[\w-]+/)?.[0];
  if (refreshToken) return { refresh_token: refreshToken };
  console.error(`[youtube] ${name} is set (${value.length} characters) but is not valid JSON`);
  throw new YouTubeError(`${name} is set, but its value is not valid. Paste it again, then redeploy.`);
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
    // Google names which half is wrong: the client's ID and secret, or the refresh token.
    const fix =
      data.error === "invalid_client"
        ? "The client ID or secret is wrong or was deleted. Fix YT_CLIENT_SECRETS_JSON"
        : data.error === "unauthorized_client"
          ? "The refresh token was made with a different client ID. Fix YT_TOKEN_JSON"
          : "The refresh token expired or was revoked. Fix YT_TOKEN_JSON";
    console.error(`[youtube] token refresh failed: ${data.error} ${data.error_description ?? ""}`);
    throw new YouTubeError(`YouTube sign-in failed (${data.error}). ${fix} in Vercel, then redeploy.`);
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
