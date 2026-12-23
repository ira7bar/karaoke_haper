"use client";

import ReportForm from "./ReportForm";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, uploadAudio } from "@/lib/api";
import { AUDIO_TYPES } from "@/lib/audio-types";
import { songNameFromFile } from "@/lib/song-name";
import type { Language, PublicSong, Status } from "@/lib/types";

const REFRESH_MS = 15_000;
const RECENT_SONGS = 5;

const STATUS_LABEL: Record<Status, string> = {
  pending: "בתור",
  processing: "בהכנה",
  uploaded_private: "ממתין לאישור",
  approved: "מוכן",
  rejected: "נדחה",
  failed: "נכשל",
};

export default function QueuePage() {
  const [songs, setSongs] = useState<PublicSong[] | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setSongs((await api<{ songs: PublicSong[] }>("/api/songs")).songs);
      setError("");
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, []);

  useEffect(() => {
    const refreshIfVisible = () => {
      if (!document.hidden) void refresh();
    };
    refreshIfVisible();
    const timer = setInterval(refreshIfVisible, REFRESH_MS);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [refresh]);

  const isActive = (song: PublicSong) => song.status === "processing" || song.status === "pending";
  // The API returns newest first; the worker takes the oldest first.
  const active = songs?.filter(isActive).reverse() ?? [];
  active.sort((a, b) => Number(b.status === "processing") - Number(a.status === "processing"));
  const recent = songs?.filter((song) => !isActive(song) && song.status !== "rejected").slice(0, RECENT_SONGS) ?? [];

  return (
    <>
      <h1 className="brand">קריוקי חאפר</h1>
      <SubmitForm onQueued={refresh} />
      {error && <p className="message error" role="alert">{error}</p>}
      {songs === null ? (
        !error && <p className="muted">טוען את התור…</p>
      ) : (
        <>
          <SongList heading="הבאים בתור" songs={active} empty="אין שירים בתור. אפשר להוסיף שיר למעלה." />
          {recent.length > 0 && <SongList heading="שירים אחרונים" songs={recent} />}
        </>
      )}
      <ReportForm />
    </>
  );
}

function SubmitForm({ onQueued }: { onQueued: () => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState<Language>("he");
  const [lyricsLink, setLyricsLink] = useState("");
  const [lyrics, setLyrics] = useState("");
  const audioInput = useRef<HTMLInputElement>(null);
  const filledName = useRef("");
  const found = useRef({ lyrics: "", link: "", byLink: false });
  const [finding, setFinding] = useState(false);
  const [findError, setFindError] = useState("");
  const [busy, setBusy] = useState("");
  const lyricsRequired = language !== "he" && !lyricsLink.trim();
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  /** Lyrics found for one song must not stay behind when the name changes to another. */
  function changeQuery(value: string) {
    setQuery(value);
    setFindError("");
    if (found.current.lyrics && lyrics === found.current.lyrics) setLyrics("");
    if (found.current.link && lyricsLink === found.current.link) setLyricsLink("");
  }

  async function find() {
    if (lyrics.trim() && lyrics !== found.current.lyrics && !confirm("להחליף את המילים שכבר כתובות?")) return;
    setFinding(true);
    setFindError("");
    try {
      // A link that a search by name filled in is not the visitor's choice, so search again.
      const link = lyricsLink === found.current.link && !found.current.byLink ? "" : lyricsLink;
      const result = await api<{ lyrics: string; link: string }>("/api/lyrics", { query, link });
      found.current = { ...result, byLink: !!link };
      setLyrics(found.current.lyrics);
      setLyricsLink(found.current.link);
    } catch (cause) {
      setFindError((cause as Error).message);
    } finally {
      setFinding(false);
    }
  }

  /** Fill in the name from the file, but never replace something the visitor typed. */
  function fillName(file: File | undefined) {
    if (!file || (query.trim() && query !== filledName.current)) return;
    filledName.current = songNameFromFile(file.name);
    changeQuery(filledName.current);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const file = audioInput.current?.files?.[0];
    if (!file) return;
    setBusy("מעלה את הקובץ…");
    setMessage(null);
    try {
      const audioId = await uploadAudio(file);
      setBusy("מוסיף…");
      await api("/api/songs", { query, language, lyricsLink, lyrics, audioId });
      if (audioInput.current) audioInput.current.value = "";
      setQuery("");
      setLyricsLink("");
      setLyrics("");
      found.current = { lyrics: "", link: "", byLink: false };
      setMessage({ text: "השיר נוסף לתור.", ok: true });
      await onQueued();
    } catch (cause) {
      setMessage({ text: (cause as Error).message, ok: false });
    } finally {
      setBusy("");
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <label htmlFor="query">מבצע ושם השיר</label>
      <input
        id="query" dir="auto" required disabled={finding} maxLength={200} autoComplete="off" aria-describedby="query-hint"
        value={query} onChange={(event) => changeQuery(event.target.value)}
      />
      <p id="query-hint" className="hint">
        כותבים כך: מבצע - שיר. אפשר להשאיר ריק ולבחור קובץ, והשם יועתק ממנו.
      </p>

      <label htmlFor="audio">קובץ שמע</label>
      <input
        ref={audioInput} id="audio" type="file" required disabled={finding} aria-describedby="audio-hint"
        onChange={(event) => fillName(event.target.files?.[0])}
        accept={["audio/*", ...Object.keys(AUDIO_TYPES).map((extension) => `.${extension}`)].join(",")}
      />
      <p id="audio-hint" className="hint">
        השיר המקורי, עד 10 דקות.
        <br />
        אפשר להיעזר בשירות <bdi dir="ltr">YouTube to MP3</bdi> כלשהו (נא להקפיד על איכות גבוהה)
      </p>

      <label htmlFor="language">שפה</label>
      <select id="language" value={language} onChange={(event) => setLanguage(event.target.value as Language)}>
        <option value="he">עברית</option>
        <option value="en">אנגלית</option>
        <option value="other">אחרת</option>
      </select>

      <label htmlFor="lyrics">מילים{!lyricsRequired && " (לא חובה)"}</label>
      <button type="button" className="find" disabled={!!busy || finding} onClick={find}>
        {finding ? "מחפש…" : "חיפוש בשירונט"}
      </button>
      {findError && <p className="message error" role="alert">{findError}</p>}
      <textarea
        id="lyrics" dir="auto" required={lyricsRequired} rows={lyrics ? 14 : 4} maxLength={10_000} aria-describedby="lyrics-hint"
        value={lyrics} onChange={(event) => setLyrics(event.target.value)}
      />
      <p id="lyrics-hint" className="hint">
        {lyrics
          ? "כדאי לעבור על המילים ולתקן אם צריך. כך הן יופיעו בסרטון."
          : language === "he"
            ? "אם זה נשאר ריק, נחפש את המילים כשנכין את השיר. שיר בלי מילים לא יפורסם."
            : "בשירים שלא בעברית צריך להדביק את המילים כאן."}
      </p>
      <details>
        <summary>נמצא שיר אחר? אפשר לחפש לפי קישור</summary>
        <label htmlFor="lyrics-link">קישור לשיר בשירונט</label>
        <input
          id="lyrics-link" dir="ltr" inputMode="url" maxLength={500} autoComplete="off"
          value={lyricsLink} onChange={(event) => setLyricsLink(event.target.value)}
        />
      </details>

      <button type="submit" className="primary" disabled={!!busy || finding}>{busy || "הוספה לתור"}</button>
      {message && (
        <p className={message.ok ? "message" : "message error"} role={message.ok ? "status" : "alert"}>
          {message.text}
        </p>
      )}
    </form>
  );
}

function SongList({ heading, songs, empty }: { heading: string; songs: PublicSong[]; empty?: string }) {
  return (
    <section>
      <h2>{heading}</h2>
      {songs.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="songs">
          {songs.map((song) => (
            <li key={song.id}>
              <span className="name">
                <bdi className="title">{song.title ?? song.query_text}</bdi>
                {song.artist && <bdi>{song.artist}</bdi>}
              </span>
              {song.youtube_url && (
                <a href={song.youtube_url} target="_blank" rel="noreferrer">לצפייה</a>
              )}
              <span className="status">{STATUS_LABEL[song.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
