"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Report } from "@/lib/types";

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export default function Reports() {
  const [reports, setReports] = useState<Report[] | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setReports((await api<{ reports: Report[] }>("/api/admin/reports")).reports);
      setError("");
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function remove(id: string) {
    if (!confirm("Delete this report?")) return;
    try {
      await api(`/api/admin/reports/${id}/delete`, {});
      await refresh();
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  return (
    <section>
      <h2>Bugs and suggestions{reports && ` (${reports.length})`}</h2>
      {error && <p className="message error" role="alert">{error}</p>}
      {reports?.length === 0 && <p className="muted">No reports.</p>}
      {reports?.map((report) => (
        <article key={report.id} className="panel">
          <p className="hint">{DATE.format(new Date(report.created_at))}, <bdi>{report.name ?? "no name"}</bdi></p>
          <p className="report-text" dir="auto">{report.message}</p>
          {report.image_url && (
            <a href={report.image_url} target="_blank" rel="noreferrer">
              <img src={report.image_url} alt="Attached to the report" loading="lazy" />
            </a>
          )}
          <div className="actions"><button onClick={() => remove(report.id)}>Delete</button></div>
        </article>
      ))}
    </section>
  );
}
