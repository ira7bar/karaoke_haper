import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { requireEnv } from "./env";

const COOKIE = "karaoke_admin";
const MAX_AGE_SECONDS = 12 * 60 * 60;

function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

// Signing with the password means that changing it also ends every session.
function sign(expires: string): string {
  return createHmac("sha256", requireEnv("ADMIN_PASSWORD")).update(`admin:${expires}`).digest("hex");
}

export function checkPassword(password: string): boolean {
  return safeEqual(password, requireEnv("ADMIN_PASSWORD"));
}

export async function startSession(): Promise<void> {
  const expires = String(Date.now() + MAX_AGE_SECONDS * 1000);
  (await cookies()).set(COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true,
    // Strict also blocks cross-site requests to the admin API.
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function endSession(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

export async function isAdmin(): Promise<boolean> {
  const [expires, signature] = ((await cookies()).get(COOKIE)?.value ?? "").split(".");
  if (!expires || !signature) return false;
  return safeEqual(signature, sign(expires)) && Number(expires) > Date.now();
}
