import type { Metadata } from "next";
import {
  Plus_Jakarta_Sans,
  Geist_Mono,
  Cormorant_Garamond,
  Playfair_Display,
  Lora,
  DM_Sans,
  Nunito,
} from "next/font/google";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const cormorant = Cormorant_Garamond({
  variable: "--font-cormorant",
  // Event title option only: fetched when a gallery uses it, not preloaded on every route.
  preload: false,
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const playfair = Playfair_Display({
  variable: "--font-playfair",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const lora = Lora({
  variable: "--font-lora",
  // Event title option only: fetched when a gallery uses it, not preloaded on every route.
  preload: false,
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  // Event title option only: fetched when a gallery uses it, not preloaded on every route.
  preload: false,
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const nunito = Nunito({
  variable: "--font-nunito",
  subsets: ["latin"],
  weight: ["400", "600", "700", "800"],
});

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
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${geistMono.variable} ${cormorant.variable} ${playfair.variable} ${lora.variable} ${dmSans.variable} ${nunito.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
