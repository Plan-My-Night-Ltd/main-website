import type { Metadata, Viewport } from "next";
import { Jost } from "next/font/google";
import { Booted } from "@/components/booted";
import { BottomNav } from "@/components/bottom-nav";
import { SiteFooter } from "@/components/site-footer";
import { SignedOutOnly } from "@/components/signed-out-only";
import { SiteHeader } from "@/components/site-header";
import { siteUrl } from "@/lib/site-url";
import "./globals.css";

const jost = Jost({
  variable: "--font-jost",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Your London night, planned in a minute | PlanMyNights",
    template: "%s | PlanMyNights",
  },
  description:
    "Dinner, drinks and dancing in London, arranged in order with the walk between each stop. Every venue shows the nearest Tube, dress code, door policy and how late it's open.",
};

// Lets the page run under the iPhone home indicator; the bottom bar pads itself clear of it.
export const viewport: Viewport = { viewportFit: "cover" };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en-GB" className={jost.variable}>
      <body className="flex min-h-dvh flex-col pb-(--bottom-nav)">
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <SignedOutOnly>
          <SiteFooter />
        </SignedOutOnly>
        <BottomNav />
        <Booted />
      </body>
    </html>
  );
}
