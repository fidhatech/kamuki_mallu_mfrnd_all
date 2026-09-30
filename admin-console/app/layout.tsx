import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Source_Serif_4 } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "next-themes";
import { AuthedShell } from "../components/AuthedShell";
import { Toaster } from "../components/ui/sonner";

// This console's own voice, not a marketing-site port: a ledger for a paid creator economy
// (credits, per-minute rates, earnings, suspensions), read by an internal ops team for long
// stretches. Source Serif 4 carries headings and the wordmark — a printed-ledger authority
// that a geometric sans can't — while IBM Plex Sans (UI chrome) and IBM Plex Mono (every
// number: credits, rates, IDs, timestamps) are a genuine superfamily, so data and its labels
// read as one system. globals.css wires these onto --font-heading / --font-sans / --font-mono.

const sourceSerif = Source_Serif_4({
  variable: "--font-source-serif",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  display: "swap",
});

const plexSans = IBM_Plex_Sans({
  variable: "--font-plex-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Mallu Frnd Admin",
  description: "Admin console for the Mallu Frnd creator platform.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${sourceSerif.variable} ${plexSans.variable} ${plexMono.variable} h-full`}
    >
      {/* Extensions (Grammarly, ColorZilla) stamp attributes on <body> before hydration. */}
      <body className="min-h-full" suppressHydrationWarning>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          {/* Lives here, not inside each page, so the sidebar and the session check
           * persist across client-side navigations instead of remounting — and re-checking
           * the backend — on every route change. */}
          <AuthedShell>{children}</AuthedShell>
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
