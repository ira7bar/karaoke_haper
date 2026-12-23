"""Measure a track and bring it to a normal volume."""

import json
import logging
import subprocess
from pathlib import Path

log = logging.getLogger("karaoke.loudness")

# YouTube turns louder videos down to about this level, but never turns quiet ones up.
TARGET_LUFS = -14.0
MAX_GAIN_DB = 20.0


def loudness_filter(audio: Path) -> str:
    """An ffmpeg filter that brings the track to TARGET_LUFS without clipping."""
    result = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-i", str(audio), "-vn", "-af", "loudnorm=print_format=json", "-f", "null", "-"],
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
