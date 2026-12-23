"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { AdminSong } from "@/lib/types";
import AutoApprove from "./AutoApprove";
import EditSong from "./EditSong";
import Reports from "./Reports";

export default function AdminPanel() {
  const router = useRouter();
  const [songs, setSongs] = useState<AdminSong[] | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setSongs((await api<{ songs: AdminSong[] }>("/api/admin/songs")).songs);
      setError("");
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const queue = songs?.filter((song) => song.status === "pending" || song.status === "processing") ?? [];
  const queueLength = queue.length;

  // Follow the worker without pressing Refresh.
  useEffect(() => {
    if (!queueLength) return;
    const timer = setInterval(refresh, 15_000);
    return () => clearInterval(timer);
  }, [queueLength, refresh]);

  async function signOut() {
    await api("/api/admin/logout", {});
    router.refresh();
  }

  const review = songs?.filter((song) => song.status === "uploaded_private") ?? [];
  const failed = songs?.filter((song) => song.status === "failed") ?? [];

  return (
    <>
      <header className="bar">
        <h1>Admin</h1>
        <button onClick={refresh}>Refresh</button>
        <button onClick={signOut}>Sign out</button>
      </header>
      {error && <p className="message error" role="alert">{error}</p>}
      <AutoApprove />
      {songs === null ? (
        !error && <p className="muted">Loading…</p>
      ) : (
        <>
          <Queue songs={queue} onChanged={refresh} />
          <section>
            <h2>Waiting for approval ({review.length})</h2>
            {review.length === 0 && <p className="muted">No videos to review.</p>}
            {review.map((song) => <SongCard key={song.id} song={song} onChanged={refresh} />)}
          </section>
          <section>
            <h2>Failed ({failed.length})</h2>
            {failed.length === 0 && <p className="muted">No failed songs.</p>}
            {failed.map((song) => <SongCard key={song.id} song={song} onChanged={refresh} />)}
          </section>
        </>
      )}
      <Reports />
    </>
  );
}

/** A run normally claims its first song within two minutes. */
const STUCK_MS = 6 * 60_000;

function Queue({ songs, onChanged }: { songs: AdminSong[]; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState("");
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const working = songs.some((song) => song.status === "processing");

  /** What is happening with a song, and whether the admin has to start it. */
  function progress(song: AdminSong): { text: string; canStart: boolean } {
    if (song.status === "processing") return { text: "Being made now", canStart: false };
    if (song.locked_by !== "selected") return { text: "Not started. Press Make.", canStart: true };
    if (working) return { text: "Next in line, starts by itself", canStart: false };
    const stuck = Date.now() - Date.parse(song.updated_at) > STUCK_MS;
    return stuck
      ? { text: "This should have started by now. Press Make to try again.", canStart: true }
      : { text: "Starting by itself, takes a minute or two", canStart: false };
  }

  const startable = songs.filter((song) => progress(song).canStart);

  /** Make one song, or every waiting song when no ID is given. */
  async function make(id?: string) {
    setBusy(id ?? "all");
    setMessage(null);
    try {
      await api("/api/admin/run", { id });
      setMessage({ error: false, text: "Started. Each video takes about 3 to 7 minutes." });
      await onChanged();
    } catch (cause) {
      setMessage({ error: true, text: (cause as Error).message });
    } finally {
      setBusy("");
    }
  }

  return (
    <section>
      <h2>In the queue ({songs.length})</h2>
      {songs.length === 0 && <p className="muted">No songs are waiting.</p>}
      {songs.length > 0 && (
        <ul className="queue">
          {songs.map((song) => (
            <li key={song.id}>
              <span>
                <bdi>{song.title ?? song.query_text}</bdi>
                <small>{progress(song).text}</small>
              </span>
              {song.status === "pending" && (
                <div className="actions">
                  <button onClick={() => setEditing(editing === song.id ? "" : song.id)}>{editing === song.id ? "Cancel" : "Edit"}</button>
                  {progress(song).canStart && (
                    <button disabled={!!busy} onClick={() => make(song.id)}>{busy === song.id ? "Starting…" : "Make"}</button>
                  )}
                </div>
              )}
              {song.status === "pending" && editing === song.id && (
                <EditSong song={song} onDone={async () => { setEditing(""); await onChanged(); }} />
              )}
            </li>
          ))}
        </ul>
      )}
      {startable.length > 1 && (
        <button className="primary" disabled={!!busy} onClick={() => make()}>
          {busy === "all" ? "Starting…" : `Make all (${startable.length})`}
        </button>
      )}
      {message && <p className={message.error ? "message error" : "message"} role="status">{message.text}</p>}
    </section>
  );
}

function LyricsSource({ source }: { source: string | null }) {
  const link = source?.match(/https:\/\/shironet\.mako\.co\.il\/\S+/)?.[0];
  if (!link) return source ?? "none yet";
  return <>{source !== link && "edited, from the "}<a href={link} target="_blank" rel="noreferrer">submitted Shironet link</a></>;
}

function SongCard({ song, onChanged }: { song: AdminSong; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");

  async function run(action: "approve" | "reject" | "retry") {
    setBusy(action);
    setError("");
    try {
      await api(`/api/admin/songs/${song.id}/${action}`, {});
      await onChanged();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <article className="panel">
      <h3>
        <bdi className="title">{song.title ?? song.query_text}</bdi>
        {song.artist && <bdi className="artist">{song.artist}</bdi>}
      </h3>
      <p className="hint">
        Attempts: {song.attempts}. Lyrics: <LyricsSource source={song.lyrics_source} />. ID: <code>{song.id}</code>
      </p>
      {song.status === "failed" && (
        <p className="message error" dir="auto">{song.error_message ?? "No error message was recorded."}</p>
      )}
      {song.preview_image_url && (
        <img width={960} height={540} src={song.preview_image_url} alt="Preview of the lyrics image" loading="lazy" />
      )}
      {song.lyrics_text ? (
        <details open={!song.preview_image_url}>
          <summary>Lyrics</summary>
          <pre dir="auto">{song.lyrics_text}</pre>
        </details>
      ) : (
        <p className="hint">No lyrics{song.status === "uploaded_private" && ", so it cannot be published. Press Edit to add them"}.</p>
      )}
      <div className="actions">
        {song.status === "uploaded_private" && (
          <button className="primary" disabled={!!busy} onClick={() => run("approve")}>
            {busy === "approve" ? "Publishing…" : "Approve"}
          </button>
        )}
        <button disabled={!!busy} onClick={() => setEditing(!editing)}>{editing ? "Cancel edit" : "Edit"}</button>
        <button disabled={!!busy} onClick={() => run("retry")}>Retry</button>
        <button disabled={!!busy} onClick={() => run("reject")}>Reject</button>
        {song.youtube_url && (
          <a href={song.youtube_url} target="_blank" rel="noreferrer">Open on YouTube</a>
        )}
        {song.source_url && (
          <a href={song.source_url} target="_blank" rel="noreferrer">Original</a>
        )}
      </div>
      {editing && <EditSong song={song} onDone={onChanged} />}
      {error && <p className="message error" role="alert">{error}</p>}
    </article>
  );
}
