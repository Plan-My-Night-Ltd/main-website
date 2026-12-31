import type { Metadata, Viewport } from "next";
import { Jost, Marcellus } from "next/font/google";
import { Booted } from "@/components/booted";
import { BottomNav } from "@/components/bottom-nav";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { siteUrl } from "@/lib/site-url";
import "./globals.css";

const jost = Jost({
  variable: "--font-jost",
  subsets: ["latin"],
});
const marcellus = Marcellus({
  variable: "--font-marcellus",
  subsets: ["latin"],
  weight: "400",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Plan My Nights | Your night in London, planned in a minute",
    template: "%s | Plan My Nights",
  },
  description:
    "Dinner, drinks and dancing in London. Tell us the night you want and we'll pick the places, put them in order and give you the links to book.",
};

// Lets the page run under the iPhone home indicator; the bottom bar pads itself clear of it.
export const viewport: Viewport = { viewportFit: "cover" };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en-GB" className={`${jost.variable} ${marcellus.variable}`}>
      <body className="flex min-h-dvh flex-col pb-(--bottom-nav)">
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <SiteFooter />
        <BottomNav />
        <Booted />
      </body>
    </html>
  );
}
