import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Influence Radar — Instagram discovery",
  description: "Queue scraper jobs and stream influencer results into Google Sheets.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
