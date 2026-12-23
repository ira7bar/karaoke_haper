import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { fail, serverError } from "@/lib/http";
import { listReports } from "@/lib/reports";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    if (!(await isAdmin())) return fail(401, "Sign in first.");
    return NextResponse.json({ reports: await listReports() });
  } catch (cause) {
    console.error("[GET /api/admin/reports]", cause);
    return fail(500, "Could not load the reports. Has supabase/migrations/002_reports.sql been run?");
  }
}
