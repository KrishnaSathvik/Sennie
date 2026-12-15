import type { Metadata, Viewport } from "next";
import { Hedvig_Letters_Serif, Instrument_Sans } from "next/font/google";
import { Keyboard } from "@/components/Keyboard";
import { THEME_FIRST } from "@/lib/client/theme";
import "./globals.css";

const display = Hedvig_Letters_Serif({ subsets: ["latin"], weight: "400", variable: "--font-display", display: "swap" });
const body = Instrument_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-body", display: "swap" });

export const metadata: Metadata = {
  title: "Sennie. See. Listen. Create. Together.",
  description: "An AI companion that listens, watches and creates with you. Share what you’re doing, explore something new, or simply talk.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbf8f3" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The first script may set data-theme before React arrives.
    <html lang="en" className={`${display.variable} ${body.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_FIRST }} />
      </head>
      <body>
        <Keyboard />
        {children}
      </body>
    </html>
  );
}
