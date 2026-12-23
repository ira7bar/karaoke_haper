"""Mux the instrumental and the lyrics image into an MP4 with ffmpeg."""

import logging
import subprocess
from pathlib import Path

from .config import SongError

log = logging.getLogger("karaoke.video")


def _run(command: list[str]) -> str:
    log.debug("Running: %s", " ".join(command))
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode != 0:
        raise SongError(f"{command[0]} failed: {result.stderr.strip()[-600:]}")
    return result.stdout.strip()


def get_duration(audio: Path) -> float:
    output = _run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(audio)])
    try:
        return float(output)
    except ValueError:
        raise SongError("The file has no readable audio") from None


def make_video(audio: Path, image: Path, output: Path) -> Path:
    duration = get_duration(audio)
    log.info("Encoding a %.0fs video", duration)
    _run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-loop", "1", "-framerate", "5", "-i", str(image),
            "-i", str(audio),
            "-map", "0:v", "-map", "1:a",
            "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage", "-crf", "18",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            # An explicit length; -shortest overshoots with a looped image.
            "-t", f"{duration:.3f}",
            "-movflags", "+faststart",
            str(output),
        ]
    )
    return output
