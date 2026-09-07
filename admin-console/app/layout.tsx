import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fidha Admin",
  description: "Admin console for the Fidha creator platform.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
