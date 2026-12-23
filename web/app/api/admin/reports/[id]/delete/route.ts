import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { fail, serverError } from "@/lib/http";
import { deleteReport } from "@/lib/reports";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    if (!(await isAdmin())) return fail(401, "Sign in first.");
    if (!UUID.test(id)) return fail(404, "Not found.");
    await deleteReport(id);
    return NextResponse.json({ ok: true });
  } catch (cause) {
    return serverError(`admin delete report ${id}`, cause);
  }
}
