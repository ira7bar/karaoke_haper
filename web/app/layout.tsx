import type { Metadata, Viewport } from "next";
import { Rubik } from "next/font/google";
import "./globals.css";

const rubik = Rubik({ subsets: ["latin", "hebrew"], display: "swap" });

export const metadata: Metadata = {
  title: "Karaoke queue",
  description: "Ask for a song and get a karaoke version.",
};

export const viewport: Viewport = { themeColor: "#16122e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={rubik.className}>
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
