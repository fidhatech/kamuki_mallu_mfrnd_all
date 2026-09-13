import type { Metadata } from "next";
import { Geist, IBM_Plex_Mono, Inter } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "next-themes";
import { Toaster } from "../components/ui/sonner";

// Pivoted from the IBM Plex superfamily toward DESIGN.md's own voice — Geist is DESIGN.md's
// own documented open-source substitute for GT Walsheim Medium (the marketing site's display
// face), scaled down for dashboard sizes rather than 110px poster type. Inter Variable is
// DESIGN.md's body face, ported unchanged (it's the one piece of DESIGN.md that's brand-
// independent). Plex Mono stays: it was never a DESIGN.md concern, just this console's own
// choice for machine values (hosts, IDs, credits, timestamps).
// globals.css wires these onto --font-sans / --font-heading / --font-mono.

const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
  weight: ["500", "600"],
  display: "swap",
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Fidha Admin",
  description: "Admin console for the Fidha creator platform.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geist.variable} ${inter.variable} ${plexMono.variable} h-full`}
    >
      <body className="min-h-full">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          {children}
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
