import "server-only";
import { NextResponse } from "next/server";

export function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

/** Log the real cause on the server and return a generic message. */
export function serverError(context: string, cause: unknown) {
  console.error(`[${context}]`, cause);
  return fail(500, "Something went wrong on the server. Check the server logs.");
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
