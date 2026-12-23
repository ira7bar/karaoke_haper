"""Lyrics lookup: Shironet for Hebrew songs, then whatever is stored on the row."""

import logging
import re
import unicodedata
from dataclasses import dataclass, field
from urllib.parse import parse_qs, urljoin, urlparse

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
    # 'shironet' | 'manual' | 'fallback' | the submitted Shironet link | 'edited', or 'edited <link>'
    source: str
    credits: list[str] = field(default_factory=list)  # such as 'מילים: ...'


def _words(text: str) -> set[str]:
    """Words without niqqud or punctuation, for loose comparison."""
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return set(re.findall(r"\w+", re.sub(r"['\"׳״]", "", stripped).lower()))


def _find_song_url(html: str, title: str, artist: str | None) -> str | None:
    """The search result with exactly this title, and this artist when several share it."""
    matches = []
    for link in BeautifulSoup(html, "html.parser").select('a.search_link_name_big[href*="wrkid="]'):
        if _words(link.get_text(" ")) != _words(title):
            continue
        singer = link.find_next_sibling("a")
        singer_words = _words(singer.get_text(" ")) if singer else set()
        url = urljoin(SHIRONET, link["href"])
        if artist and singer_words & _words(artist):
            return url
        matches.append(url)
    # The artist may be spelled in another alphabet, so accept a title that is unique.
    return matches[0] if len(matches) == 1 else None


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


def _extract_credits(html: str) -> list[str]:
    soup = BeautifulSoup(html, "html.parser")
    credits = []
    for label, prop in (("מילים", "lyricist"), ("לחן", "composer")):
        names = [tag["content"].strip() for tag in soup.select(f'meta[itemprop="{prop}"][content]')]
        if any(names):
            credits.append(f"{label}: {', '.join(filter(None, names))}")
    return credits


def canonical_shironet_url(url: str | None) -> str | None:
    """Rebuild a Shironet lyrics link from its IDs, or None if it is not one."""
    parsed = urlparse((url or "").strip())
    params = parse_qs(parsed.query)
    performer, work = params.get("prfid", [""])[0], params.get("wrkid", [""])[0]
    if parsed.hostname != "shironet.mako.co.il" or not re.fullmatch(r"[0-9]+/[0-9]+", f"{performer}/{work}"):
        return None
    return f"{SHIRONET}/artist?type=lyrics&lang=1&prfid={performer}&wrkid={work}"


def _get_page(session: requests.Session, url: str, **kwargs) -> str:
    response = session.get(url, timeout=15, **kwargs)
    response.raise_for_status()
    if not response.url.startswith(SHIRONET):
        raise requests.RequestException("Shironet answered with a bot check")
    return response.text


def fetch_shironet(title: str, artist: str | None, link: str | None = None) -> Lyrics | None:
    """Open `link` if given, otherwise search. Any failure is logged and returns None."""
    try:
        with requests.Session() as session:
            session.headers.update(HEADERS)
            url = link
            if url is None:
                # Search by title only: Shironet finds nothing when the artist is added.
                results = _get_page(session, f"{SHIRONET}/searchSongs", params={"q": title})
                url = _find_song_url(results, title, artist)
            if url is None:
                log.warning("Shironet: no clear match for %r by %r", title, artist)
                return None
            page = _get_page(session, url)
    except requests.RequestException as exc:
        log.warning("Shironet lookup failed: %s", exc)
        return None
    text = _extract_lyrics(page)
    if not text:
        log.warning("Shironet: no lyrics found on %s", url)
        return None
    log.info("Shironet: found %d lines at %s", text.count("\n") + 1, url)
    return Lyrics(text, link or "shironet", _extract_credits(page))


def clean(text: str | None) -> str | None:
    """Trim every line and collapse runs of blank lines."""
    lines = [line.strip() for line in (text or "").splitlines()]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip() or None


def get_lyrics(song: dict, title: str, artist: str | None) -> Lyrics:
    stored = clean(song.get("lyrics_text"))

    # 'manual' on the row means these exact lyrics were already chosen; keep them.
    if stored and song.get("lyrics_source") == "manual":
        return Lyrics(stored, "manual")
    # An admin edited lyrics that came from Shironet: keep the text, and look up only the credits.
    source = song.get("lyrics_source") or ""
    if stored and source.startswith("edited"):
        link = canonical_shironet_url(source.removeprefix("edited"))
        found = fetch_shironet(title, artist, link)
        return Lyrics(stored, source, found.credits if found else [])
    # A submitted link names the exact page, so never replace it with a search result.
    link = canonical_shironet_url(song.get("lyrics_source"))
    if link or song["language"] == "he":
        found = fetch_shironet(title, artist, link)
        if found:
            return found
    if stored:
        log.info("Using the lyrics stored with the request")
        return Lyrics(stored, song.get("lyrics_source") or "manual")

    log.warning("No lyrics available; rendering a title card only")
    return Lyrics(None, link or "fallback")
