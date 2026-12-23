"""Draw lyrics onto the background template, with correct right-to-left Hebrew."""

import logging
import math
import unicodedata
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, features

from .config import BACKGROUND_PATH, FONT_PATH

log = logging.getLogger("karaoke.render")

WIDTH, HEIGHT = 1920, 1080
MARGIN = 90
COLUMN_GAP = 60
TEXT_COLOR = "#ffffff"
TITLE_COLOR = "#ffd166"

# HarfBuzz (through Raqm) does the shaping and reordering itself. Without it,
# python-bidi reorders the text first. Never do both, or Hebrew comes out reversed.
USE_RAQM = features.check("raqm")


def is_rtl(text: str) -> bool:
    return any(unicodedata.bidirectional(c) in ("R", "AL") for c in text)


def _font(size: int, weight: int) -> ImageFont.FreeTypeFont:
    engine = ImageFont.Layout.RAQM if USE_RAQM else ImageFont.Layout.BASIC
    font = ImageFont.truetype(str(FONT_PATH), size, layout_engine=engine)
    font.set_variation_by_axes([weight])
    return font


def _shape(text: str) -> tuple[str, dict]:
    """Text and Pillow arguments that draw `text` in the right visual order."""
    direction = "rtl" if is_rtl(text) else "ltr"
    if USE_RAQM:
        return text, {"direction": direction}
    from bidi.algorithm import get_display

    return get_display(text, base_dir="R" if direction == "rtl" else "L"), {}


def _width(text: str, font: ImageFont.FreeTypeFont) -> float:
    shaped, kwargs = _shape(text)
    return font.getlength(shaped, **kwargs)


def _draw_centered(draw, text: str, x: float, y: float, font, fill: str) -> None:
    shaped, kwargs = _shape(text)
    draw.text(
        (x, y), shaped, font=font, fill=fill, anchor="ma",
        stroke_width=max(1, font.size // 24), stroke_fill="#0b0a1a", **kwargs,
    )


def _wrap(text: str, font, max_width: float) -> list[str]:
    """Wrap in logical order; reordering happens per visual line when drawing."""
    lines, current = [], ""
    words = []
    for word in text.split():
        # Break up a "word" that is wider than the column (such as "aaaa..." spam).
        pieces = max(1, math.ceil(_width(word, font) / (max_width * 0.8)))
        step = math.ceil(len(word) / pieces)
        words += [word[i : i + step] for i in range(0, len(word), step)]
    for word in words:
        candidate = f"{current} {word}".strip()
        if current and _width(candidate, font) > max_width:
            lines.append(current)
            current = word
        else:
            current = candidate
    return lines + [current]


def _truncate(text: str, font, max_width: float) -> str:
    if _width(text, font) <= max_width:
        return text
    while text and _width(text + "…", font) > max_width:
        text = text[:-1]
    return text.rstrip() + "…"


def _layout(lines: list[str], size: int, columns: int, height: int, cut_to_fit=False) -> list[list[str]] | None:
    """Split lines into columns. If they do not fit, drop the overflow or return None."""
    per_column = int(height // (size * 1.4))
    if len(lines) > per_column * columns and not cut_to_fit:
        return None

    font = _font(size, 500)
    column_width = (WIDTH - 2 * MARGIN - (columns - 1) * COLUMN_GAP) / columns
    wrapped: list[str] = []
    for line in lines:
        wrapped += _wrap(line, font, column_width) if line else [""]

    if cut_to_fit and len(wrapped) > per_column * columns:
        log.warning("Lyrics too long for one image; dropping %d lines", len(wrapped) - per_column * columns)
        wrapped = wrapped[: per_column * columns]
    # Balance the columns instead of filling the first ones to the brim.
    target = -(-len(wrapped) // columns)
    if target > per_column:
        return None
    result = []
    remaining = wrapped
    for index in range(columns):
        while remaining and not remaining[0]:
            remaining = remaining[1:]  # no blank line at the top of a column
        if index == columns - 1:
            cut = len(remaining)
        else:
            cut = min(target, len(remaining))
            # Prefer to break between verses when one ends close by.
            for near in range(cut, cut if cut_to_fit else max(cut - 4, 0), -1):
                if near < len(remaining) and not remaining[near]:
                    cut = near
                    break
        if cut > per_column:
            return None
        result.append(remaining[:cut])
        remaining = remaining[cut:]
    return [column for column in result if column]


def _fit(lines: list[str], height: int) -> tuple[int, list[list[str]]]:
    """Largest font that fits, preferring fewer columns at equal size."""
    for size in range(64, 23, -4):
        for columns in (1, 2, 3, 4):
            layout = _layout(lines, size, columns, height)
            if layout:
                return size, layout
    return size, _layout(lines, size, columns, height, cut_to_fit=True)


def render_image(title: str, artist: str | None, lyrics: str | None, output: Path) -> Path:
    log.info("Rendering image (shaping: %s)", "HarfBuzz" if USE_RAQM else "python-bidi")
    image = Image.open(BACKGROUND_PATH).convert("RGB").resize((WIDTH, HEIGHT))
    draw = ImageDraw.Draw(image)
    center, usable = WIDTH / 2, WIDTH - 2 * MARGIN

    if not lyrics:
        title_font, artist_font = _font(110, 700), _font(60, 400)
        _draw_centered(draw, _truncate(title, title_font, usable), center, 400, title_font, TITLE_COLOR)
        if artist:
            _draw_centered(draw, _truncate(artist, artist_font, usable), center, 570, artist_font, TEXT_COLOR)
        image.save(output)
        return output

    heading = f"{title} - {artist}" if artist else title
    heading_font = _font(56, 700)
    _draw_centered(draw, _truncate(heading, heading_font, usable), center, 50, heading_font, TITLE_COLOR)

    top, bottom = 160, HEIGHT - 50
    size, columns = _fit(lyrics.split("\n"), bottom - top)
    log.info("Layout: %d column(s) at %dpx", len(columns), size)
    font = _font(size, 500)
    if is_rtl(lyrics):
        columns = columns[::-1]  # Hebrew readers start at the right-hand column
    column_width = (usable - (len(columns) - 1) * COLUMN_GAP) / len(columns)
    line_height = size * 1.4
    block_height = max(len(column) for column in columns) * line_height
    y_start = top + (bottom - top - block_height) / 2
    for index, column in enumerate(columns):
        x = MARGIN + index * (column_width + COLUMN_GAP) + column_width / 2
        for row, line in enumerate(column):
            if line:
                _draw_centered(draw, line, x, y_start + row * line_height, font, TEXT_COLOR)
    image.save(output)
    return output


def make_preview(image: Path, output: Path) -> Path:
    with Image.open(image) as full:
        full.convert("RGB").resize((960, 540), Image.Resampling.LANCZOS).save(output, quality=80)
    return output
