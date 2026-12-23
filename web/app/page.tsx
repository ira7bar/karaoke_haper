"use client";

import ReportForm from "./ReportForm";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, uploadAudio } from "@/lib/api";
import { AUDIO_TYPES } from "@/lib/audio-types";
import { songNameFromFile } from "@/lib/song-name";
import type { Language, PublicSong, Status } from "@/lib/types";

const REFRESH_MS = 15_000;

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
  const finished = songs?.filter((song) => !isActive(song)) ?? [];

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
          {finished.length > 0 && <SongList heading="שירים קודמים" songs={finished} />}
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
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  /** Fill in the name from the file, but never replace something the visitor typed. */
  function fillName(file: File | undefined) {
    if (!file || (query.trim() && query !== filledName.current)) return;
    filledName.current = songNameFromFile(file.name);
    setQuery(filledName.current);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const file = audioInput.current?.files?.[0];
    setBusy(file ? "מעלה את הקובץ…" : "מוסיף…");
    setMessage(null);
    try {
      const audioId = file ? await uploadAudio(file) : null;
      setBusy("מוסיף…");
      await api("/api/songs", { query, language, lyricsLink, lyrics, audioId });
      if (audioInput.current) audioInput.current.value = "";
      setQuery("");
      setLyricsLink("");
      setLyrics("");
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
      <label htmlFor="query">קישור ליוטיוב או שם השיר</label>
      <input
        id="query" dir="auto" required maxLength={200} autoComplete="off" aria-describedby="query-hint"
        value={query} onChange={(event) => setQuery(event.target.value)}
      />
      <p id="query-hint" className="hint">
        שם שיר כותבים כך: מבצע - שיר. אפשר להשאיר ריק ולבחור קובץ, והשם יועתק ממנו.
      </p>

      <label htmlFor="audio">קובץ שמע</label>
      <input
        ref={audioInput} id="audio" type="file" aria-describedby="audio-hint"
        onChange={(event) => fillName(event.target.files?.[0])}
        accept={["audio/*", ...Object.keys(AUDIO_TYPES).map((extension) => `.${extension}`)].join(",")}
      />
      <p id="audio-hint" className="hint">
        השיר המקורי, עד 10 דקות. קישור ליוטיוב בלי קובץ כנראה לא יעבוד.
        <br />
        אפשר להיעזר בשירות
        <br />
        <bdi dir="ltr">YouTube to MP3</bdi>
      </p>

      <label htmlFor="language">שפה</label>
      <select id="language" value={language} onChange={(event) => setLanguage(event.target.value as Language)}>
        <option value="he">עברית</option>
        <option value="en">אנגלית</option>
        <option value="other">אחרת</option>
      </select>

      <details>
        <summary>הוספת מילים (לא חובה)</summary>
        <p className="hint">
          {language === "he"
            ? "אנחנו מחפשים את המילים בשירונט. אם יש כמה שירים באותו שם, כדאי להוסיף קישור."
            : "אנחנו מחפשים מילים רק לשירים בעברית, אז כאן צריך להוסיף אותן."}
        </p>
        <label htmlFor="lyrics-link">קישור לשיר בשירונט</label>
        <input
          id="lyrics-link" dir="ltr" inputMode="url" maxLength={500} autoComplete="off"
          value={lyricsLink} onChange={(event) => setLyricsLink(event.target.value)}
        />
        <label htmlFor="lyrics">או להדביק את המילים</label>
        <textarea
          id="lyrics" dir="auto" rows={8} maxLength={10_000}
          value={lyrics} onChange={(event) => setLyrics(event.target.value)}
        />
      </details>

      <button type="submit" className="primary" disabled={!!busy}>{busy || "הוספה לתור"}</button>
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
