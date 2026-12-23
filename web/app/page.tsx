"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, uploadAudio } from "@/lib/api";
import { AUDIO_TYPES } from "@/lib/audio-types";
import type { Language, PublicSong, Status } from "@/lib/types";

const REFRESH_MS = 15_000;

const STATUS_LABEL: Record<Status, string> = {
  pending: "Waiting",
  processing: "Processing",
  uploaded_private: "In review",
  approved: "Ready",
  rejected: "Rejected",
  failed: "Failed",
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
      <h1 lang="he">קריוקי חאפר</h1>
      <p className="tagline">Half-assed Karaoke</p>
      <SubmitForm onQueued={refresh} />
      {error && <p className="message error" role="alert">{error}</p>}
      {songs === null ? (
        !error && <p className="muted">Loading the queue…</p>
      ) : (
        <>
          <SongList heading="Up next" songs={active} empty="Nothing is waiting. Add the first song above." />
          {finished.length > 0 && <SongList heading="Finished" songs={finished} />}
        </>
      )}
    </>
  );
}

function SubmitForm({ onQueued }: { onQueued: () => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState<Language>("he");
  const [lyricsLink, setLyricsLink] = useState("");
  const [lyrics, setLyrics] = useState("");
  const audioInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const file = audioInput.current?.files?.[0];
    setBusy(file ? "Uploading the audio…" : "Adding…");
    setMessage(null);
    try {
      const audioId = file ? await uploadAudio(file) : null;
      setBusy("Adding…");
      await api("/api/songs", { query, language, lyricsLink, lyrics, audioId });
      if (audioInput.current) audioInput.current.value = "";
      setQuery("");
      setLyricsLink("");
      setLyrics("");
      setMessage({ text: "Added to the queue.", ok: true });
      await onQueued();
    } catch (cause) {
      setMessage({ text: (cause as Error).message, ok: false });
    } finally {
      setBusy("");
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <label htmlFor="query">YouTube link or song name</label>
      <input
        id="query" dir="auto" required maxLength={200} autoComplete="off" aria-describedby="query-hint"
        value={query} onChange={(event) => setQuery(event.target.value)}
      />
      <p id="query-hint" className="hint">
        Write a name as: artist - song.
      </p>

      <label htmlFor="audio">Audio file</label>
      <input
        ref={audioInput} id="audio" type="file" aria-describedby="audio-hint"
        accept={["audio/*", ...Object.keys(AUDIO_TYPES).map((extension) => `.${extension}`)].join(",")}
      />
      <p id="audio-hint" className="hint">
        The original song, up to 10 minutes. Without a file, a YouTube link will probably fail.
      </p>

      <label htmlFor="language">Language</label>
      <select id="language" value={language} onChange={(event) => setLanguage(event.target.value as Language)}>
        <option value="he">Hebrew</option>
        <option value="en">English</option>
        <option value="other">Other</option>
      </select>

      <details>
        <summary>Add the lyrics yourself (optional)</summary>
        <p className="hint">
          {language === "he"
            ? "We look for the words on Shironet. Add a link if it might pick the wrong song."
            : "We only look for the words of Hebrew songs, so add them here."}
        </p>
        <label htmlFor="lyrics-link">Shironet link</label>
        <input
          id="lyrics-link" dir="ltr" inputMode="url" maxLength={500} autoComplete="off"
          value={lyricsLink} onChange={(event) => setLyricsLink(event.target.value)}
        />
        <label htmlFor="lyrics">Or paste the words</label>
        <textarea
          id="lyrics" dir="auto" rows={8} maxLength={10_000}
          value={lyrics} onChange={(event) => setLyrics(event.target.value)}
        />
      </details>

      <button type="submit" className="primary" disabled={!!busy}>{busy || "Add to queue"}</button>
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
                <a href={song.youtube_url} target="_blank" rel="noreferrer">Watch</a>
              )}
              <span className="status">{STATUS_LABEL[song.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
