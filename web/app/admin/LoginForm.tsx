"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";

export default function LoginForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/login", { password });
      router.refresh();
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <h1>ניהול</h1>
      <form className="panel" onSubmit={submit}>
        <label htmlFor="password">סיסמה</label>
        <input
          id="password" dir="ltr" type="password" required autoComplete="current-password"
          value={password} onChange={(event) => setPassword(event.target.value)}
        />
        <button type="submit" className="primary" disabled={busy}>{busy ? "נכנס…" : "כניסה"}</button>
        {error && <p className="message error" role="alert">{error}</p>}
      </form>
    </>
  );
}
