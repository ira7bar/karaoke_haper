"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { AdminSong } from "@/lib/types";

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
      {songs === null ? (
        !error && <p className="muted">Loading…</p>
      ) : (
        <>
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
    </>
  );
}

function LyricsSource({ source }: { source: string | null }) {
  if (!source?.startsWith("https://shironet.mako.co.il/")) return source ?? "none yet";
  return <a href={source} target="_blank" rel="noreferrer">submitted Shironet link</a>;
}

function SongCard({ song, onChanged }: { song: AdminSong; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState("");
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
        <p className="hint">No lyrics{song.status === "uploaded_private" && ", so the video shows only the title"}.</p>
      )}
      <div className="actions">
        {song.status === "uploaded_private" && (
          <button className="primary" disabled={!!busy} onClick={() => run("approve")}>
            {busy === "approve" ? "Publishing…" : "Approve"}
          </button>
        )}
        <button disabled={!!busy} onClick={() => run("retry")}>Retry</button>
        <button disabled={!!busy} onClick={() => run("reject")}>Reject</button>
        {song.youtube_url && (
          <a href={song.youtube_url} target="_blank" rel="noreferrer">Open on YouTube</a>
        )}
        {song.source_url && (
          <a href={song.source_url} target="_blank" rel="noreferrer">Original</a>
        )}
      </div>
      {error && <p className="message error" role="alert">{error}</p>}
    </article>
  );
}
