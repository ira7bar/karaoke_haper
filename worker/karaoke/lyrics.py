"""Lyrics lookup: Shironet for Hebrew songs, then whatever is stored on the row."""

import logging
import re
import unicodedata
from dataclasses import dataclass
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup

log = logging.getLogger("karaoke.lyrics")

SHIRONET = "https://shironet.mako.co.il"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36",
    "Accept-Language": "he-IL,he;q=0.9,en;q=0.5",
}


@dataclass
class Lyrics:
    text: str | None
    source: str  # 'shironet' | 'manual' | 'fallback'


def _words(text: str) -> set[str]:
    """Words without niqqud or punctuation, for loose comparison."""
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return set(re.findall(r"\w+", re.sub(r"['\"׳״]", "", stripped).lower()))


def _find_song_url(html: str, wanted: str) -> str | None:
    """First search result whose whole song name appears in what we searched for."""
    wanted_words = _words(wanted)
    for link in BeautifulSoup(html, "html.parser").select('a[href*="type=lyrics"][href*="wrkid="]'):
        name_words = _words(link.get_text(" "))
        if name_words and name_words <= wanted_words:
            return urljoin(SHIRONET, link["href"])
    return None


def _extract_lyrics(html: str) -> str | None:
    soup = BeautifulSoup(html, "html.parser")
    node = soup.select_one('[itemprop="Lyrics"], .artist_lyrics_text')
    if node is None:
        return None
    # Source newlines are only formatting; the real line breaks are <br> tags.
    for text in node.find_all(string=True):
        text.replace_with(re.sub(r"\s+", " ", text))
    for br in node.find_all("br"):
        br.replace_with("\n")
    return clean(node.get_text())


def fetch_shironet(title: str, artist: str | None) -> str | None:
    """Best effort. Any failure is logged and returns None."""
    query = " ".join(filter(None, [title, artist]))
    try:
        with requests.Session() as session:
            session.headers.update(HEADERS)
            search = session.get(f"{SHIRONET}/searchSongs", params={"q": query}, timeout=15)
            search.raise_for_status()
            url = _find_song_url(search.text, query)
            if url is None:
                log.warning("Shironet: no matching song for %r (or the site blocked us)", query)
                return None
            page = session.get(url, timeout=15)
            page.raise_for_status()
            text = _extract_lyrics(page.text)
    except requests.RequestException as exc:
        log.warning("Shironet request failed: %s", exc)
        return None
    if not text:
        log.warning("Shironet: no lyrics found on %s", url)
        return None
    log.info("Shironet: found %d lines at %s", text.count("\n") + 1, url)
    return text


def clean(text: str | None) -> str | None:
    """Trim every line and collapse runs of blank lines."""
    lines = [line.strip() for line in (text or "").splitlines()]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip() or None


def get_lyrics(song: dict, title: str, artist: str | None) -> Lyrics:
    stored = clean(song.get("lyrics_text"))

    # 'manual' on the row means these exact lyrics were already chosen; keep them.
    if stored and song.get("lyrics_source") == "manual":
        return Lyrics(stored, "manual")
    if song["language"] == "he":
        found = fetch_shironet(title, artist)
        if found:
            return Lyrics(found, "shironet")
    if stored:
        log.info("Using the lyrics stored with the request")
        return Lyrics(stored, song.get("lyrics_source") or "manual")

    log.warning("No lyrics available; rendering a title card only")
    return Lyrics(None, "fallback")
