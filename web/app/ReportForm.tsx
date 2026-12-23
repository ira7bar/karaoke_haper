"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { shrinkImage } from "@/lib/shrink-image";

export default function ReportForm() {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const imageInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const file = imageInput.current?.files?.[0];
      const image = file ? await shrinkImage(file) : null;
      await api("/api/reports", { message: text, name, image });
      if (imageInput.current) imageInput.current.value = "";
      setText("");
      setResult({ text: "הדיווח נשלח. תודה!", ok: true });
    } catch (cause) {
      setResult({ text: (cause as Error).message, ok: false });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="report">
      <summary>דיווח על תקלה או הצעה</summary>
      <form className="panel" onSubmit={submit}>
        <label htmlFor="report-text">מה קרה, או מה כדאי לשפר?</label>
        <textarea
          id="report-text" dir="auto" rows={5} required maxLength={2000}
          value={text} onChange={(event) => setText(event.target.value)}
        />
        <label htmlFor="report-name">שם (לא חובה)</label>
        <input
          id="report-name" dir="auto" maxLength={80} autoComplete="name"
          value={name} onChange={(event) => setName(event.target.value)}
        />
        <label htmlFor="report-image">תמונה (לא חובה)</label>
        <input ref={imageInput} id="report-image" type="file" accept="image/*" />
        <button type="submit" className="primary" disabled={busy}>{busy ? "שולח…" : "שליחה"}</button>
        {result && (
          <p className={result.ok ? "message" : "message error"} role={result.ok ? "status" : "alert"}>{result.text}</p>
        )}
      </form>
    </details>
  );
}
