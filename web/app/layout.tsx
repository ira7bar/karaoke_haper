import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "קריוקי חאפר",
  description: "Half-assed Karaoke. מבקשים שיר ומקבלים גרסת קריוקי.",
};

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he" dir="rtl">
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
