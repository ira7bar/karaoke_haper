import { NextResponse } from "next/server";
import { checkPassword, startSession } from "@/lib/auth";
import { fail, readJson, serverError } from "@/lib/http";

export async function POST(request: Request) {
  try {
    const { password } = await readJson(request);
    if (typeof password !== "string" || !checkPassword(password)) {
      console.warn("[admin] failed login");
      await new Promise((resolve) => setTimeout(resolve, 1000)); // slow down guessing
      return fail(401, "Wrong password.");
    }
    await startSession();
    return NextResponse.json({ ok: true });
  } catch (cause) {
    return serverError("admin login", cause);
  }
}
