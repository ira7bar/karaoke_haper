"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";

const TIME = new Intl.DateTimeFormat("en-GB", { weekday: "long", hour: "2-digit", minute: "2-digit" });

type State = { until: string | null };

export default function AutoApprove() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (on?: boolean) => {
    setBusy(true);
    try {
      setState(await api<State>("/api/admin/auto-approve", on === undefined ? undefined : { on }));
      setError("");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Show it as off when the time runs out while the page is open.
  const until = state?.until;
  useEffect(() => {
    if (!until) return;
    const timer = setTimeout(() => setState({ until: null }), Math.max(0, Date.parse(until) - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);

  function toggle() {
    if (until) return load(false);
    if (confirm("For the next 12 hours, every new video will go public without your review. Turn on?")) return load(true);
  }

  return (
    <section>
      <h2>Auto-approve{state && (until ? ": ON" : ": off")}</h2>
      {state && (
        <>
          <p className="hint">
            {until
              ? `New videos go public by themselves until ${TIME.format(new Date(until))}.`
              : "Turn this on for a party: new videos go public without your review for 12 hours."}
            {" "}Videos already waiting for approval stay there.
          </p>
          <div className="actions">
            <button className={until ? "primary" : undefined} disabled={busy} onClick={toggle}>
              {until ? "Turn off" : "Turn on for 12 hours"}
            </button>
          </div>
        </>
      )}
      {error && <p className="message error" role="alert">{error}</p>}
    </section>
  );
}
