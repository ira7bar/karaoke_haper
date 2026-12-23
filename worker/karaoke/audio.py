"""Get the source audio with yt-dlp, and strip the vocals with audio-separator."""

import base64
import binascii
import logging
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import requests

from .config import Config, SongError
from .loudness import loudness_filter
from .video import run_command

log = logging.getLogger("karaoke.audio")

YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"}
VIDEO_ID = re.compile(r"[\w-]{11}", re.ASCII)

# "(Official Video)", "[Lyrics]", "(קליפ רשמי)" and similar.
TITLE_NOISE = re.compile(
    r"[(\[][^)\]]*(official|video|audio|lyric|clip|קליפ|רשמי|מילים|אודיו)[^)\]]*[)\]]",
    re.IGNORECASE,
)


@dataclass
class SourceAudio:
    path: Path
    title: str | None = None
    artist: str | None = None


def canonical_youtube_url(url: str) -> str:
    """Rebuild the URL from its video ID, so yt-dlp never sees an arbitrary address."""
    parsed = urlparse(url.strip())
    host = (parsed.hostname or "").lower()
    video_id = ""
    if host == "youtu.be":
        video_id = parsed.path.strip("/")
    elif host in YOUTUBE_HOSTS:
        parts = parsed.path.strip("/").split("/")
        if parts[0] == "watch":
            video_id = parse_qs(parsed.query).get("v", [""])[0]
        elif parts[0] in {"shorts", "live", "embed"} and len(parts) > 1:
            video_id = parts[1]
    if parsed.scheme not in {"http", "https"} or not VIDEO_ID.fullmatch(video_id):
        raise SongError(f"Not a YouTube video link: {url[:200]}")
    return f"https://www.youtube.com/watch?v={video_id}"


def split_title(raw: str) -> tuple[str, str | None]:
    """'Artist - Song (Official Video)' -> ('Song', 'Artist')."""
    cleaned = TITLE_NOISE.sub("", raw).strip()
    parts = re.split(r"\s+[-–—|]\s+", cleaned)
    if len(parts) >= 2 and parts[0] and parts[1]:
        return parts[1].strip(), parts[0].strip()
    return cleaned or raw, None


def fetch_youtube_title(url: str) -> str | None:
    """The video's title. This works even where YouTube blocks downloads."""
    try:
        response = requests.get(
            "https://www.youtube.com/oembed", params={"format": "json", "url": canonical_youtube_url(url)}, timeout=15
        )
        response.raise_for_status()
        return response.json()["title"]
    except (requests.RequestException, KeyError) as exc:
        log.warning("Could not read the video's title: %s", exc)
        return None


def write_cookies(cookies_b64: str, work_dir: Path) -> Path | None:
    if not cookies_b64:
        return None
    try:
        data = base64.b64decode("".join(cookies_b64.split()), validate=True)
    except binascii.Error:
        raise SongError("YT_COOKIES_B64 is not valid base64") from None
    path = work_dir / "cookies.txt"
    path.touch(mode=0o600)
    path.write_bytes(data)
    return path


def download_youtube(url: str, work_dir: Path, cfg: Config) -> SourceAudio:
    import yt_dlp

    url = canonical_youtube_url(url)
    cookies = write_cookies(cfg.yt_cookies_b64, work_dir)
    options = {
        "format": "bestaudio/best",
        "outtmpl": str(work_dir / "source.%(ext)s"),
        "noplaylist": True,
        "noprogress": True,
        "retries": 3,
        "logger": logging.getLogger("karaoke.yt_dlp"),
        "js_runtimes": {"deno": {}, "node": {}},
    }
    if cookies:
        options["cookiefile"] = str(cookies)

    log.info("Downloading %s (cookies: %s)", url, "yes" if cookies else "no")
    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=False)
            duration = info.get("duration")
            if info.get("is_live") or not duration:
                raise SongError("Live streams are not supported")
            if duration > cfg.max_duration_seconds:
                raise SongError(
                    f"The video is {duration:.0f}s long; the limit is {cfg.max_duration_seconds}s"
                )
            info = ydl.process_ie_result(info, download=True)
            path = Path(info["requested_downloads"][0]["filepath"])
    except yt_dlp.utils.DownloadError as exc:
        message = str(exc)
        if "not a bot" in message or "Sign in" in message:
            message = (
                "YouTube blocked the download. Submit the song again with an audio file, "
                f"or refresh YT_COOKIES_B64. ({message})"
            )
        raise SongError(message) from exc

    title, artist = split_title(info.get("title") or "")
    return SourceAudio(path, info.get("track") or title, info.get("artist") or artist)


def remove_vocals(source: Path, work_dir: Path, cfg: Config) -> Path:
    # Imported here because it loads torch, which takes several seconds.
    from audio_separator.separator import Separator

    Path(cfg.model_dir).mkdir(parents=True, exist_ok=True)
    # The model drops much of the music from quiet recordings, so raise the volume first.
    leveled = work_dir / "leveled.wav"
    run_command(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(source), "-vn",
         "-af", loudness_filter(source), "-ar", "44100", "-c:a", "pcm_s24le", str(leveled)]
    )
    log.info("Removing vocals with %s", cfg.separator_model)
    separator = Separator(
        output_dir=str(work_dir),
        model_file_dir=cfg.model_dir,
        output_format="WAV",
        output_single_stem="Instrumental",
    )
    separator.load_model(model_filename=cfg.separator_model)
    separator.separate(str(leveled), custom_output_names={"Instrumental": "instrumental"})

    instrumental = work_dir / "instrumental.wav"
    if not instrumental.is_file() or instrumental.stat().st_size == 0:
        raise SongError("Vocal removal produced no instrumental track")
    return instrumental
