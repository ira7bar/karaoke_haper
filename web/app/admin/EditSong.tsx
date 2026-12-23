"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import type { AdminSong } from "@/lib/types";

/** Before the worker has split "artist - song" itself, do the same to fill in the form. */
function initialNames(song: AdminSong) {
  if (song.title) return { title: song.title, artist: song.artist ?? "" };
  const [first, ...rest] = song.query_text.split(/\s+[-–—|]\s+/);
  return rest.length ? { title: rest[0], artist: first } : { title: first, artist: "" };
}

export default function EditSong({ song, onDone }: { song: AdminSong; onDone: () => Promise<void> }) {
  const [names, setNames] = useState(() => initialNames(song));
  const [lyrics, setLyrics] = useState(song.lyrics_text ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const remake = song.status !== "pending";
  const field = (name: string) => `${name}-${song.id}`;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/songs/${song.id}/edit`, { ...names, lyrics });
      await onDone();
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="panel edit" onSubmit={save}>
      <label htmlFor={field("artist")}>Artist</label>
      <input
        id={field("artist")} dir="auto" maxLength={200}
        value={names.artist} onChange={(event) => setNames({ ...names, artist: event.target.value })}
      />
      <label htmlFor={field("title")}>Title</label>
      <input
        id={field("title")} dir="auto" required maxLength={200}
        value={names.title} onChange={(event) => setNames({ ...names, title: event.target.value })}
      />
      <label htmlFor={field("lyrics")}>Lyrics</label>
      <textarea
        id={field("lyrics")} dir="auto" rows={14} maxLength={10_000}
        value={lyrics} onChange={(event) => setLyrics(event.target.value)}
      />
      <p className="hint">
        Leave the lyrics empty to look them up on Shironet.
        {remake && " Saving makes a new video. The old one stays private on YouTube until you delete it there."}
      </p>
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Saving…" : remake ? "Save and make again" : "Save"}
      </button>
      {error && <p className="message error" role="alert">{error}</p>}
    </form>
  );
}
