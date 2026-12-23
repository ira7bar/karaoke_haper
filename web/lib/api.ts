/** Upload an audio file straight to storage and return the ID to queue it with. */
export async function uploadAudio(file: File): Promise<string> {
  const upload = await api<{ id: string; url: string; contentType: string }>("/api/uploads", {
    filename: file.name,
    size: file.size,
  });
  const response = await fetch(upload.url, {
    method: "PUT",
    headers: { "Content-Type": upload.contentType },
    body: file,
  }).catch(() => null);
  if (!response?.ok) {
    console.error("Audio upload failed", response?.status, await response?.text());
    throw new Error("The audio upload failed. Check your connection and try again.");
  }
  return upload.id;
}

/** Browser-side fetch that always throws an Error with a readable message. */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `The server returned an error (${response.status}).`);
  return data as T;
}
