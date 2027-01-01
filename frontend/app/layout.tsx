import type { Metadata } from "next";
import { preload } from "react-dom";
import "./fonts.css";
import "./globals.css";

/**
 * Fonts nearly every page shows in its first paint. The rest (the event title
 * options, and every other subset) are fetched when a page uses them.
 * File names must match app/fonts.css.
 */
const FONT_PRELOADS = [
  "/fonts/plusjakartasans-v12-latin.woff2",
  "/fonts/geistmono-v6-latin.woff2",
  "/fonts/playfairdisplay-v40-latin.woff2",
  "/fonts/nunito-v32-latin.woff2",
];

export const metadata: Metadata = {
  title: "Delivery — Photography",
  description: "Branded delivery landing pages for photography studios.",
  // Private client galleries, studio dashboards and studio custom domains must
  // never appear in search results (guests' faces, couple names). Child routes
  // inherit this; previews on WhatsApp etc. still work because robots.txt is
  // not used to block crawling.
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
  icons: {
    icon: [{ url: "/vyavasth-icon.svg", type: "image/svg+xml" }],
    shortcut: ["/vyavasth-icon.svg"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  for (const href of FONT_PRELOADS) {
    preload(href, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  }
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
