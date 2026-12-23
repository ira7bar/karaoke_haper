#!/usr/bin/env python3
"""Karaoke queue worker.

  python worker/run_queue.py            process up to MAX_SONGS queued songs
  python worker/run_queue.py --check    verify configuration; claims nothing
  python worker/run_queue.py --smoke song.mp3 --lyrics words.txt --title "..."
                                        make a local MP4; no Supabase, no YouTube
"""

import argparse
import logging
import os
import shutil
import signal
import sys
import tempfile
from pathlib import Path

import requests

from karaoke import audio, lyrics, notify, render, video
from karaoke.config import Config, ConfigError, SongError
from karaoke.db import Database

log = logging.getLogger("karaoke")


def setup_logging() -> None:
    logging.basicConfig(
        level=os.environ.get("LOG_LEVEL", "").upper() or "INFO",
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
        stream=sys.stdout,
    )
    logging.getLogger("googleapiclient").setLevel(logging.WARNING)


def cleanup(work_dir: Path, cfg: Config) -> None:
    if cfg.keep_temp:
        log.info("KEEP_TEMP=1, leaving %s", work_dir)
        return
    shutil.rmtree(work_dir, ignore_errors=True)
    log.info("Removed temporary files")


def build_video(source: Path, title: str, artist: str | None, words: lyrics.Lyrics, work_dir: Path, cfg: Config):
    """Everything between having the audio and having a finished MP4."""
    image = render.render_image(title, artist, words, cfg.channel_name, work_dir / "lyrics.png")
    instrumental = audio.remove_vocals(source, work_dir, cfg)
    return video.make_video(instrumental, image, work_dir / "karaoke.mp4"), image


def get_source_audio(song: dict, work_dir: Path, db: Database, cfg: Config) -> audio.SourceAudio:
    manual = db.download_manual_audio(song["id"], work_dir)
    if manual:
        seconds = video.get_duration(manual)
        if seconds > cfg.max_duration_seconds:
            raise SongError(f"The audio is {seconds:.0f}s long; the limit is {cfg.max_duration_seconds}s")
        if song.get("title"):  # from an earlier attempt, or edited by an admin
            return audio.SourceAudio(manual, song["title"], song.get("artist"))
        name = audio.fetch_youtube_title(song["source_url"]) if song.get("source_url") else None
        title, artist = audio.split_title(name or song["query_text"])
        return audio.SourceAudio(manual, title, artist)
    if song.get("source_url"):
        return audio.download_youtube(song["source_url"], work_dir, cfg)
    raise SongError(
        "No audio file or YouTube link was given. Submit the song again with an audio file, or "
        f"upload it to the '{cfg.audio_bucket}' storage bucket as {song['id']}.mp3 and press Retry."
    )


def process_song(song: dict, db: Database, credentials, cfg: Config) -> None:
    from karaoke import youtube

    work_dir = Path(tempfile.mkdtemp(prefix="karaoke-"))
    try:
        source = get_source_audio(song, work_dir, db, cfg)
        title = source.title or song["query_text"]
        words = lyrics.get_lyrics(song, title, source.artist)
        db.update_song(
            song["id"], title=title, artist=source.artist,
            lyrics_text=words.text, lyrics_source=words.source,
        )
        if not words.text:
            notify.email_missing_lyrics(cfg, title, source.artist)
            raise SongError("No lyrics were found, so no video was made. Press Edit to add them.")

        mp4, image = build_video(source.path, title, source.artist, words, work_dir, cfg)
        preview_url = db.upload_preview(song["id"], render.make_preview(image, work_dir / "preview.jpg"))

        # The channel's own format: "קריוקי חאפר - artist - song".
        video_title = " - ".join(filter(None, [cfg.channel_name, source.artist, title]))
        description = f"אפשר להוסיף שירים לערוץ\n{cfg.site_url}"
        video_id = youtube.upload_private(credentials, mp4, video_title, description, song["language"])
        video_url = f"https://www.youtube.com/watch?v={video_id}"
        published = db.auto_approve() and youtube.make_public(credentials, video_id)
        db.update_song(
            song["id"],
            status="approved" if published else "uploaded_private",
            youtube_video_id=video_id,
            youtube_url=video_url,
            preview_image_url=preview_url,
            error_message=None,
        )
        if published:
            db.delete_audio(song["id"])
        notify.email_new_video(cfg, title, source.artist, video_url, published)
    finally:
        cleanup(work_dir, cfg)


def run_queue(cfg: Config) -> None:
    from karaoke import youtube

    # Check both services before claiming, so a bad secret never burns queued songs.
    cfg.require_queue_settings()
    credentials = youtube.load_credentials(cfg)
    db = Database(cfg)
    db.fail_stale_songs()

    done = failed = 0
    while done + failed < cfg.max_songs:
        song = db.claim_selected()
        if song is None and not cfg.selected_only:
            song = db.claim_next()
        if song is None:
            log.info("No selected songs are left" if cfg.selected_only else "The queue is empty")
            break
        log.info("Claimed song %s (attempt %d): %r", song["id"], song["attempts"], song["query_text"])
        try:
            process_song(song, db, credentials, cfg)
            done += 1
        except KeyboardInterrupt:
            db.mark_failed(song["id"], "The worker was cancelled or timed out.")
            raise
        except Exception as exc:
            failed += 1
            if isinstance(exc, SongError):
                log.error("Song %s failed: %s", song["id"], exc)
            else:
                log.exception("Song %s failed unexpectedly", song["id"])
            db.mark_failed(song["id"], str(exc) or type(exc).__name__)
    log.info("Finished: %d uploaded, %d failed", done, failed)

    # The workflow starts another run when this one reached its limit with songs still waiting.
    output = os.environ.get("GITHUB_OUTPUT")
    if output and db.has_selected():
        log.info("More songs are waiting; asking for another run")
        with open(output, "a", encoding="utf-8") as file:
            file.write("more=true\n")


def run_check(cfg: Config) -> None:
    from karaoke import youtube

    for tool in ("ffmpeg", "ffprobe"):
        if not shutil.which(tool):
            raise ConfigError(f"{tool} is not installed")
    log.info("OK: ffmpeg")
    cfg.require_queue_settings()
    Database(cfg).check()
    log.info("OK: Supabase")
    youtube.load_credentials(cfg)
    log.info("OK: YouTube token")


def run_smoke(args: argparse.Namespace, cfg: Config) -> None:
    text = lyrics.clean(args.lyrics.read_text(encoding="utf-8")) if args.lyrics else None
    work_dir = Path(tempfile.mkdtemp(prefix="karaoke-"))
    try:
        mp4, image = build_video(args.smoke, args.title, args.artist, lyrics.Lyrics(text, "manual"), work_dir, cfg)
        args.out.mkdir(parents=True, exist_ok=True)
        for path in (mp4, image):
            shutil.copy(path, args.out)
            log.info("Wrote %s", args.out / path.name)
    finally:
        cleanup(work_dir, cfg)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="verify configuration and exit")
    mode.add_argument("--smoke", type=Path, metavar="AUDIO", help="make a local video from this audio file")
    parser.add_argument("--lyrics", type=Path, help="lyrics text file (with --smoke)")
    parser.add_argument("--title", default="Smoke test", help="(with --smoke)")
    parser.add_argument("--artist", help="(with --smoke)")
    parser.add_argument("--out", type=Path, default=Path("smoke-output"), help="(with --smoke)")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    setup_logging()
    # Actions cancels with SIGINT then SIGTERM; treat both as KeyboardInterrupt.
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        cfg = Config.from_env()
        if args.check:
            run_check(cfg)
        elif args.smoke:
            run_smoke(args, cfg)
        else:
            run_queue(cfg)
    except (ConfigError, SongError) as exc:
        log.error("%s", exc)
        return 1
    except requests.RequestException as exc:
        log.error("Could not reach Supabase: %s", exc)
        return 1
    except KeyboardInterrupt:
        log.error("Interrupted")
        return 130
    # A failed song is recorded on its row, so the run itself still succeeds.
    return 0


if __name__ == "__main__":
    sys.exit(main())
