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
        <h1>ניהול</h1>
        <button onClick={refresh}>רענון</button>
        <button onClick={signOut}>יציאה</button>
      </header>
      {error && <p className="message error" role="alert">{error}</p>}
      {songs === null ? (
        !error && <p className="muted">טוען…</p>
      ) : (
        <>
          <section>
            <h2>ממתינים לאישור ({review.length})</h2>
            {review.length === 0 && <p className="muted">אין סרטונים לאישור.</p>}
            {review.map((song) => <SongCard key={song.id} song={song} onChanged={refresh} />)}
          </section>
          <section>
            <h2>נכשלו ({failed.length})</h2>
            {failed.length === 0 && <p className="muted">אין שירים שנכשלו.</p>}
            {failed.map((song) => <SongCard key={song.id} song={song} onChanged={refresh} />)}
          </section>
        </>
      )}
    </>
  );
}

const SOURCE_LABEL: Record<string, string> = { shironet: "שירונט", manual: "הוזנו ידנית", fallback: "לא נמצאו" };

function LyricsSource({ source }: { source: string | null }) {
  if (!source?.startsWith("https://shironet.mako.co.il/")) return source ? (SOURCE_LABEL[source] ?? source) : "אין עדיין";
  return <a href={source} target="_blank" rel="noreferrer">הקישור שנשלח לשירונט</a>;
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
        ניסיונות: {song.attempts}. מילים: <LyricsSource source={song.lyrics_source} />. מזהה: <code dir="ltr">{song.id}</code>
      </p>
      {song.status === "failed" && (
        <p className="message error" dir="auto">{song.error_message ?? "לא נשמרה הודעת שגיאה."}</p>
      )}
      {song.preview_image_url && (
        <img width={960} height={540} src={song.preview_image_url} alt="תצוגה מקדימה של דף המילים" loading="lazy" />
      )}
      {song.lyrics_text ? (
        <details open={!song.preview_image_url}>
          <summary>מילים</summary>
          <pre dir="auto">{song.lyrics_text}</pre>
        </details>
      ) : (
        <p className="hint">אין מילים{song.status === "uploaded_private" && ", ולכן בסרטון מופיעה רק הכותרת"}.</p>
      )}
      <div className="actions">
        {song.status === "uploaded_private" && (
          <button className="primary" disabled={!!busy} onClick={() => run("approve")}>
            {busy === "approve" ? "מפרסם…" : "אישור ופרסום"}
          </button>
        )}
        <button disabled={!!busy} onClick={() => run("retry")}>ניסיון נוסף</button>
        <button disabled={!!busy} onClick={() => run("reject")}>דחייה</button>
        {song.youtube_url && (
          <a href={song.youtube_url} target="_blank" rel="noreferrer">צפייה ביוטיוב</a>
        )}
        {song.source_url && (
          <a href={song.source_url} target="_blank" rel="noreferrer">המקור</a>
        )}
      </div>
      {error && <p className="message error" role="alert">{error}</p>}
    </article>
  );
}
