import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Cadence's Lair — Manhattan Cleaning Marketplace",
  description: "Book verified independent cleaners in Manhattan.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <a href="/" className="brand">Cadence&apos;s Lair</a>
          <nav>
            <a href="/search">Find a cleaner</a>
            <a href="/dashboard">My bookings</a>
            <a href="/login">Log in</a>
          </nav>
        </header>
        <main className="site-main">{children}</main>
      </body>
    </html>
  );
}
