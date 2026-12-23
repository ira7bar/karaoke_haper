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
MARGIN = 90
COLUMN_GAP = 90
USUAL_COLUMNS, MAX_COLUMNS = 3, 4  # the last one is only for very long lyrics
LYRICS_TOP = 235
LYRICS_WEIGHT = 400
LINE_HEIGHT = 1.38
VERSE_GAP = 0.85  # of a line
MAX_SIZE, SMALL_SIZE, TINY_SIZE, MIN_SIZE = 72, 44, 32, 24
KEEP_SIZE = 0.9  # give up at most 10% of the text size to keep verses whole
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


def _wrap_evenly(text: str, font, max_width: float) -> list[str]:
    """Wrap into as few lines as possible, without leaving a single word on the last one."""
    parts = _wrap(text, font, max_width)
    if 1 < len(parts) <= 3:
        for share in (0.55, 0.65, 0.75, 0.85, 0.93):
            narrower = _wrap(text, font, max_width * share)
            if len(narrower) == len(parts):
                return narrower
    return parts


def _height(column: list[str]) -> float:
    """In rows. The blank line between two verses takes less than a full row."""
    return sum(1 if line else VERSE_GAP for line in column)


def _find_columns(lines: list[str], widths: list[float], count: int, rows: float) -> tuple[int, list[list[str]]] | None:
    """Cut the lines into `count` columns that fit the image side by side, or return None.

    Of all the ways that fit, take the one that splits the fewest verses, then the most even one.
    Returns how many it splits (a stranded single line counts twice) and the columns.
    """
    end = len(lines)
    room = WIDTH - 2 * MARGIN - (count - 1) * COLUMN_GAP
    heights = [1 if line else VERSE_GAP for line in lines]

    def split_cost(cut: int) -> int:
        if cut == end or not lines[cut - 1] or not lines[cut]:
            return 0  # between verses
        stranded = cut == 1 or not lines[cut - 2] or cut + 1 == end or not lines[cut + 1]
        return 2 if stranded else 1

    # The state after each column: (cut, verses split) -> (width used, unevenness, cuts).
    states: dict[tuple[int, int], list[tuple[float, float, tuple[int, ...]]]] = {(0, 0): [(0, 0, ())]}
    for column in range(count):
        following: dict[tuple[int, int], list[tuple[float, float, tuple[int, ...]]]] = {}
        for (start, cost), options in states.items():
            while start < end and not lines[start]:
                start += 1  # no blank line at the top of a column
            width = height = 0.0
            for cut in range(start + 1, end + 1):
                width = max(width, widths[cut - 1])
                height += heights[cut - 1]
                if height > rows:
                    break
                if not lines[cut - 1] or (column == count - 1 and cut != end):
                    continue
                for used, uneven, cuts in options:
                    if used + width <= room:
                        option = (used + width, uneven + height**2, (*cuts, start, cut))
                        following.setdefault((cut, cost + split_cost(cut)), []).append(option)
        # Keep only options that no other option beats on both width and evenness.
        states = {}
        for key, options in following.items():
            kept: list[tuple[float, float, tuple[int, ...]]] = []
            for option in sorted(options):
                if not kept or option[1] < kept[-1][1]:
                    kept.append(option)
            states[key] = kept
    finished = [(cost, option[1], option[2]) for (_, cost), options in states.items() for option in options]
    if not finished:
        return None
    splits, _, cuts = min(finished)
    return splits, [lines[a:b] for a, b in zip(cuts[::2], cuts[1::2])]


def _largest(
    lines: list[str], height: int, sizes: range, wrap: bool, most_columns: int
) -> tuple[int, list[list[str]]] | None:
    """The largest text at which all the lyrics fit, or slightly smaller if that keeps verses whole."""
    best = None  # (verses split, size, columns)
    for size in sizes:
        if best and (best[0] == 0 or size < largest * KEEP_SIZE):
            break
        rows = height / (size * LINE_HEIGHT)
        for count in range(1, most_columns + 1):
            # Each break between columns can swallow the gap between two verses.
            if _height(lines) > rows * count + VERSE_GAP * (count - 1):
                continue
            font = _font(size, LYRICS_WEIGHT)
            fitted = lines
            if wrap:
                column_width = (WIDTH - 2 * MARGIN - (count - 1) * COLUMN_GAP) / count
                fitted = [part for line in lines for part in (_wrap_evenly(line, font, column_width) if line else [""])]
                if _height(fitted) > rows * count + VERSE_GAP * (count - 1):
                    continue
            found = _find_columns(fitted, [_width(line, font) if line else 0 for line in fitted], count, rows)
            if found:
                if best is None:
                    largest = size
                if best is None or found[0] < best[0]:
                    best = (found[0], size, found[1])
    return best and best[1:]


def _fit(lines: list[str], height: int) -> tuple[int, list[list[str]]]:
    """Large text that can be read from across a room, with enough space around it."""
    best = _fit_columns(lines, height, USUAL_COLUMNS)
    if not best or best[0] < TINY_SIZE:
        more = _fit_columns(lines, height, MAX_COLUMNS)
        if more and (not best or more[0] > best[0]):
            best = more
    return best or (MIN_SIZE, _cut_to_fit(lines, height))


def _fit_columns(lines: list[str], height: int, most_columns: int) -> tuple[int, list[list[str]]] | None:
    whole = _largest(lines, height, range(MAX_SIZE, MIN_SIZE - 1, -2), False, most_columns)
    size = whole[0] if whole else 0
    if size >= SMALL_SIZE:
        return whole
    # Break long lines in two if that makes small text clearly larger.
    sizes = range(SMALL_SIZE, max(MIN_SIZE, int(size * 1.15)) - 1, -2)
    return _largest(lines, height, sizes, True, most_columns) or whole


def _cut_to_fit(lines: list[str], height: int) -> list[list[str]]:
    """Fill every column at the smallest size, and drop what is left."""
    font = _font(MIN_SIZE, LYRICS_WEIGHT)
    rows = height / (MIN_SIZE * LINE_HEIGHT)
    column_width = (WIDTH - 2 * MARGIN - (MAX_COLUMNS - 1) * COLUMN_GAP) / MAX_COLUMNS
    columns: list[list[str]] = [[]]
    for line in lines:
        for part in _wrap(line, font, column_width) if line else [""]:
            if _height([*columns[-1], part]) > rows:
                if len(columns) == MAX_COLUMNS:
                    log.warning("Lyrics too long for one image; the end is missing")
                    return columns
                columns.append([])
            if part or columns[-1]:
                columns[-1].append(part)
    return columns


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
        size, columns = _fit(lyrics.text.split("\n"), HEIGHT - LYRICS_TOP - 30)
        log.info("Layout: %d column(s) at %dpx", len(columns), size)
        font = _font(size, LYRICS_WEIGHT)
        widths = [max(_width(line, font) for line in column if line) for column in columns]
        gap = max(COLUMN_GAP, (WIDTH - 2 * MARGIN - sum(widths)) / len(columns))
        x = near  # the first column is on the side where reading starts
        for column, width in zip(columns, widths):
            y = LYRICS_TOP
            for line in column:
                if line:
                    _draw(draw, line, x, y, font, right=rtl)
                y += size * LINE_HEIGHT * (1 if line else VERSE_GAP)
            x += -(width + gap) if rtl else width + gap
    image.save(output)
    return output


def make_preview(image: Path, output: Path) -> Path:
    with Image.open(image) as full:
        full.convert("RGB").resize((960, 540), Image.Resampling.LANCZOS).save(output, quality=80)
    return output
