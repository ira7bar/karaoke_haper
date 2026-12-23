"""Environment configuration. Everything tunable is read here and nowhere else."""

import os
import socket
from dataclasses import dataclass
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parent.parent
FONT_PATH = WORKER_DIR / "assets" / "fonts" / "Rubik.ttf"
BACKGROUND_PATH = WORKER_DIR / "assets" / "background.png"


class ConfigError(Exception):
    """The worker cannot run at all; no song should be claimed."""


class SongError(Exception):
    """This song cannot be processed. The message is shown in /admin."""


def _env(name: str, default: str = "") -> str:
    # GitHub Actions passes unset secrets as empty strings, so treat "" as unset.
    return os.environ.get(name, "").strip() or default


def _env_int(name: str, default: int) -> int:
    raw = _env(name, str(default))
    try:
        value = int(raw)
    except ValueError:
        raise ConfigError(f"{name} must be a whole number, got {raw!r}") from None
    if value < 1:
        raise ConfigError(f"{name} must be at least 1, got {value}")
    return value


@dataclass(frozen=True)
class Config:
    supabase_url: str
    supabase_key: str
    yt_client_secrets_json: str
    yt_token_json: str
    yt_cookies_b64: str
    worker_id: str
    max_songs: int
    selected_only: bool
    max_duration_seconds: int
    stale_minutes: int
    separator_model: str
    model_dir: str
    preview_bucket: str
    audio_bucket: str
    channel_name: str
    site_url: str
    resend_api_key: str
    notify_email: str
    keep_temp: bool

    @classmethod
    def from_env(cls) -> "Config":
        return cls(
            supabase_url=_env("SUPABASE_URL").rstrip("/"),
            supabase_key=_env("SUPABASE_SERVICE_ROLE_KEY"),
            yt_client_secrets_json=_env("YT_CLIENT_SECRETS_JSON"),
            yt_token_json=_env("YT_TOKEN_JSON"),
            yt_cookies_b64=_env("YT_COOKIES_B64"),
            worker_id=_env("WORKER_ID", f"local-{socket.gethostname()}"),
            max_songs=_env_int("MAX_SONGS", 1),
            selected_only=_env("SELECTED_ONLY") == "true",
            max_duration_seconds=_env_int("MAX_DURATION_SECONDS", 600),
            # Must exceed the workflow's 45 minute timeout.
            stale_minutes=_env_int("STALE_MINUTES", 90),
            separator_model=_env("SEPARATOR_MODEL", "UVR-MDX-NET-Inst_HQ_3.onnx"),
            # Under ~/.cache/torch so the workflow's cache step keeps the weights.
            model_dir=_env("MODEL_DIR", str(Path.home() / ".cache/torch/audio-separator")),
            preview_bucket=_env("SUPABASE_PREVIEW_BUCKET", "karaoke-previews"),
            audio_bucket=_env("SUPABASE_AUDIO_BUCKET", "karaoke-audio"),
            channel_name=_env("CHANNEL_NAME", "קריוקי חאפר"),
            site_url=_env("SITE_URL", "https://karaoke-haper.vercel.app").rstrip("/"),
            resend_api_key=_env("RESEND_API_KEY"),
            notify_email=_env("NOTIFY_EMAIL"),
            keep_temp=_env("KEEP_TEMP") == "1",
        )

    def require_queue_settings(self) -> None:
        missing = [
            name
            for name, value in {
                "SUPABASE_URL": self.supabase_url,
                "SUPABASE_SERVICE_ROLE_KEY": self.supabase_key,
                "YT_TOKEN_JSON": self.yt_token_json,
            }.items()
            if not value
        ]
        if missing:
            raise ConfigError(f"Missing environment variables: {', '.join(missing)}")
