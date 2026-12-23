"""Mux the instrumental and the lyrics image into an MP4 with ffmpeg."""

import json
import logging
import subprocess
from pathlib import Path

from .config import SongError

log = logging.getLogger("karaoke.video")

# YouTube turns louder videos down to about this level, but never turns quiet ones up.
TARGET_LUFS = -14.0
MAX_GAIN_DB = 20.0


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


def _loudness_filter(audio: Path) -> str:
    """An ffmpeg filter that brings the track to TARGET_LUFS without clipping."""
    result = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-i", str(audio), "-af", "loudnorm=print_format=json", "-f", "null", "-"],
        capture_output=True, text=True,
    )
    try:
        measured = float(json.loads(result.stderr[result.stderr.rindex("{") : result.stderr.rindex("}") + 1])["input_i"])
    except (ValueError, KeyError):
        log.warning("Could not measure the loudness; leaving the volume as it is")
        return "anull"
    if measured < -60:  # silence, reported as -inf or close to it
        log.warning("The track is almost silent (%.1f LUFS); leaving the volume as it is", measured)
        return "anull"
    gain = min(TARGET_LUFS - measured, MAX_GAIN_DB)
    log.info("Loudness %.1f LUFS, changing the volume by %+.1f dB", measured, gain)
    # The limiter catches peaks at -1 dB; level=disabled stops it adding gain of its own.
    return f"volume={gain:.2f}dB,alimiter=limit=0.891:level=disabled"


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
            "-af", _loudness_filter(audio),
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            # An explicit length; -shortest overshoots with a looped image.
            "-t", f"{duration:.3f}",
            "-movflags", "+faststart",
            str(output),
        ]
    )
    return output
