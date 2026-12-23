"""Upload to YouTube with the Data API v3."""

import json
import logging
from pathlib import Path

from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from googleapiclient.http import MediaFileUpload

from .config import Config, ConfigError, SongError

log = logging.getLogger("karaoke.youtube")

# Covers both the worker's upload and the admin page's switch to public.
SCOPES = ["https://www.googleapis.com/auth/youtube"]


def load_credentials(cfg: Config) -> Credentials:
    """Build credentials and refresh them now, so a dead token fails before any work."""
    try:
        token = json.loads(cfg.yt_token_json)
        secrets = json.loads(cfg.yt_client_secrets_json) if cfg.yt_client_secrets_json else {}
    except json.JSONDecodeError as exc:
        raise ConfigError(f"YT_TOKEN_JSON or YT_CLIENT_SECRETS_JSON is not valid JSON: {exc}") from None
    client = secrets.get("installed") or secrets.get("web") or {}
    info = {
        "refresh_token": token.get("refresh_token"),
        "client_id": token.get("client_id") or client.get("client_id"),
        "client_secret": token.get("client_secret") or client.get("client_secret"),
    }
    missing = [name for name, value in info.items() if not value]
    if missing:
        raise ConfigError(f"The YouTube token is missing {', '.join(missing)}; run get_youtube_token.py again")

    credentials = Credentials.from_authorized_user_info(info)
    try:
        credentials.refresh(Request())
    except GoogleAuthError as exc:
        raise ConfigError(
            f"YouTube token refresh failed: {exc}. If this is invalid_grant, run get_youtube_token.py "
            "again (tokens expire after 7 days while the OAuth app is in 'Testing')."
        ) from exc
    return credentials


def upload_private(credentials: Credentials, video: Path, title: str, description: str, language: str) -> str:
    """Upload as private and return the video ID."""
    snippet = {
        # YouTube rejects angle brackets, and titles over 100 characters.
        "title": title.replace("<", "").replace(">", "").strip()[:100],
        "description": description,
        "categoryId": "10",  # Music
    }
    if language in ("he", "en"):
        snippet["defaultLanguage"] = language

    youtube = build("youtube", "v3", credentials=credentials, cache_discovery=False)
    request = youtube.videos().insert(
        part="snippet,status",
        body={
            "snippet": snippet,
            "status": {"privacyStatus": "private", "selfDeclaredMadeForKids": False},
        },
        media_body=MediaFileUpload(str(video), mimetype="video/mp4", chunksize=8 * 1024 * 1024, resumable=True),
    )
    log.info("Uploading %r (%.1f MB) as private", snippet["title"], video.stat().st_size / 1e6)
    try:
        response = None
        while response is None:
            progress, response = request.next_chunk(num_retries=5)
            if progress:
                log.info("Upload %d%%", progress.progress() * 100)
    except HttpError as exc:
        raise SongError(f"YouTube upload failed ({exc.status_code}): {exc.reason}") from exc
    log.info("Uploaded as video %s", response["id"])
    return response["id"]


def make_public(credentials: Credentials, video_id: str) -> bool:
    """Publish a video we just uploaded. On failure it stays private, for an admin to review."""
    youtube = build("youtube", "v3", credentials=credentials, cache_discovery=False)
    body = {"id": video_id, "status": {"privacyStatus": "public", "selfDeclaredMadeForKids": False}}
    try:
        response = youtube.videos().update(part="status", body=body).execute(num_retries=3)
    except (HttpError, GoogleAuthError, OSError) as exc:
        log.warning("Could not publish video %s: %s", video_id, exc)
        return False
    if response.get("status", {}).get("privacyStatus") != "public":
        log.warning("YouTube kept video %s private", video_id)
        return False
    log.info("Published video %s", video_id)
    return True
