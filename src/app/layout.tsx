import type { Metadata, Viewport } from "next";
import { Press_Start_2P, Silkscreen } from "next/font/google";
import "./globals.css";

// THE TWO FONTS, and why there are exactly two.
//
// Press Start 2P is the arcade chrome face: it is very wide, so it is used ONLY for short, ALL-CAPS
// strings — tab labels, section titles, button faces. A paragraph in it is unreadable.
// Silkscreen carries everything meant to be read: chat, item titles, German prose. It is a bitmap
// face designed on a pixel grid, which is what makes the whole app look drawn rather than typeset.
const display = Press_Start_2P({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

const body = Silkscreen({
  weight: ["400", "700"],
  subsets: ["latin"],
  variable: "--font-body",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Nova",
  description: "Nova — your personal assistant",
  manifest: "/manifest.json",
};

export const viewport: Viewport = {
  themeColor: "#0a0a0c",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      {/* h-dvh (dynamic viewport height) instead of h-screen so mobile browsers
          with a visible/retracting URL bar get the real visible height. */}
      <body className="h-dvh overflow-hidden">
        {children}
        {/* The CRT sheet. It sits over everything and takes no input, so it is felt rather than
            noticed — a scanline every other pixel row, the same trick the game's menus use. */}
        <div
          aria-hidden
          className="dg-scanlines pointer-events-none fixed inset-0 z-[60]"
        />
      </body>
    </html>
  );
}
