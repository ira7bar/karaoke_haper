import type { Metadata } from "next";
import { isAdmin } from "@/lib/auth";
import AdminPanel from "./AdminPanel";
import LoginForm from "./LoginForm";

export const metadata: Metadata = { title: "Admin - קריוקי חאפר", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  return (await isAdmin()) ? <AdminPanel /> : <LoginForm />;
}
