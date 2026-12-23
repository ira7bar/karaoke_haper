"""Draw lyrics onto the background template, with correct right-to-left Hebrew.

The layout follows the channel's existing videos: orange title, artist and credits
on the reading side, channel name in the opposite corner, lyrics in columns below.
"""

import logging
import math
import unicodedata
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, features

from .config import BACKGROUND_PATH, FONT_PATH
from .lyrics import Lyrics

log = logging.getLogger("karaoke.render")

WIDTH, HEIGHT = 1920, 1080
MARGIN = 80
COLUMN_GAP = 60
LYRICS_TOP = 230
TEXT_COLOR = "#111111"
TITLE_COLOR = "#e8631a"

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


def _draw(draw, text: str, x: float, y: float, font, right: bool, fill: str = TEXT_COLOR) -> None:
    """Draw one line whose right (or left) edge is at x."""
    shaped, kwargs = _shape(text)
    draw.text((x, y), shaped, font=font, fill=fill, anchor="ra" if right else "la", **kwargs)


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


def _split_columns(lines: list[str], columns: int, per_column: int) -> tuple[int, list[list[str]]] | None:
    """Cut the lines into columns, splitting as few verses as possible, then as evenly as possible.

    Returns the penalty (1 for each split verse, 2 if that strands a single line) and the columns.
    """
    end = len(lines)

    def penalty(cut: int) -> int:
        if cut == end or not lines[cut - 1] or not lines[cut]:
            return 0  # between verses
        stranded = cut == 1 or not lines[cut - 2] or cut + 1 == end or not lines[cut + 1]
        return 2 if stranded else 1

    # best[cut]: the best (penalty, sum of squared heights, cuts) for lines[:cut] with the columns so far.
    best: dict[int, tuple[int, int, tuple[int, ...]]] = {0: (0, 0, ())}
    answers = []
    for _ in range(columns):
        following: dict[int, tuple[int, int, tuple[int, ...]]] = {}
        for start, (cost, squares, cuts) in best.items():
            while start < end and not lines[start]:
                start += 1  # no blank line at the top of a column
            for cut in range(start + 1, min(start + per_column, end) + 1):
                if not lines[cut - 1]:
                    continue  # nor at the bottom
                option = (cost + penalty(cut), squares + (cut - start) ** 2, (*cuts, start, cut))
                if cut not in following or option < following[cut]:
                    following[cut] = option
        best = following
        if end in best:
            answers.append(best[end])
    if not answers:
        return None
    cost, _, cuts = min(answers)
    return cost, [lines[a:b] for a, b in zip(cuts[::2], cuts[1::2])]


def _layout(
    lines: list[str], size: int, columns: int, height: int, wrap=True, cut_to_fit=False
) -> tuple[int, list[list[str]]] | None:
    """Split lines into columns; see _split_columns. If they do not fit, drop the overflow or return None."""
    per_column = int(height // (size * 1.4))
    # Each break between columns can swallow the blank line between two verses.
    if len(lines) > per_column * columns + columns - 1 and not cut_to_fit:
        return None

    font = _font(size, 400)
    column_width = (WIDTH - 2 * MARGIN - (columns - 1) * COLUMN_GAP) / columns
    wrapped: list[str] = []
    for line in lines:
        wrapped += _wrap(line, font, column_width) if line else [""]
    if len(wrapped) > len(lines) and not wrap:
        return None

    if cut_to_fit and len(wrapped) > per_column * columns:
        log.warning("Lyrics too long for one image; dropping %d lines", len(wrapped) - per_column * columns)
        wrapped = wrapped[: per_column * columns]
        while not wrapped[-1]:
            wrapped.pop()
    return _split_columns(wrapped, columns, per_column)


def _fit(lines: list[str], height: int) -> tuple[int, list[list[str]]]:
    """The best mix of large text and whole verses. Lines stay whole unless the text would be tiny."""
    for wrap, smallest in ((False, 28), (True, 24)):
        best_score, best = 0.0, None
        for size in range(64, smallest - 1, -4):
            if size <= best_score:
                break  # smaller text cannot win any more
            for columns in (1, 2, 3, 4):
                layout = _layout(lines, size, columns, height, wrap)
                # Splitting a verse is worth it only if the text gets over 10% larger.
                if layout and size * 0.9 ** layout[0] > best_score:
                    best_score, best = size * 0.9 ** layout[0], (size, layout[1])
        if best:
            return best
    return size, _layout(lines, size, columns, height, cut_to_fit=True)[1]


def render_image(title: str, artist: str | None, lyrics: Lyrics, channel_name: str, output: Path) -> Path:
    log.info("Rendering image (shaping: %s)", "HarfBuzz" if USE_RAQM else "python-bidi")
    image = Image.open(BACKGROUND_PATH).convert("RGB").resize((WIDTH, HEIGHT))
    draw = ImageDraw.Draw(image)
    rtl = is_rtl(lyrics.text or title)
    near, far = (WIDTH - MARGIN, MARGIN) if rtl else (MARGIN, WIDTH - MARGIN)

    channel_font = _font(36, 600)
    _draw(draw, channel_name, far, 48, channel_font, right=not rtl)
    header_width = WIDTH - 3 * MARGIN - _width(channel_name, channel_font)
    header = [(title, _font(64, 600), 36, TITLE_COLOR), (artist, _font(40, 600), 116, TEXT_COLOR)]
    header.append((" | ".join(lyrics.credits), _font(26, 500), 170, TEXT_COLOR))
    for text, font, y, color in header:
        if text:
            _draw(draw, _truncate(text, font, header_width), near, y, font, right=rtl, fill=color)

    if lyrics.text:
        size, columns = _fit(lyrics.text.split("\n"), HEIGHT - LYRICS_TOP - 40)
        log.info("Layout: %d column(s) at %dpx", len(columns), size)
        font = _font(size, 400)
        column_step = (WIDTH - 2 * MARGIN + COLUMN_GAP) / len(columns)
        for index, column in enumerate(columns):
            # The first column is on the side where reading starts.
            x = near - index * column_step if rtl else near + index * column_step
            for row, line in enumerate(column):
                if line:
                    _draw(draw, line, x, LYRICS_TOP + row * size * 1.4, font, right=rtl)
    image.save(output)
    return output


def make_preview(image: Path, output: Path) -> Path:
    with Image.open(image) as full:
        full.convert("RGB").resize((960, 540), Image.Resampling.LANCZOS).save(output, quality=80)
    return output
