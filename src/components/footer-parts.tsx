"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// The footer is for everyone, signed in or not: it's where the privacy policy lives. While
// someone is planning or looking at their own nights it's kept short, without the list of areas.
const ownPages = ["/plan", "/account", "/favourites"];
const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

export function FooterFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (under(pathname, "/control-center")) return null;
  return <footer className="border-t border-line bg-black">{children}</footer>;
}

export function WhileBrowsing({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return ownPages.some((p) => under(pathname, p)) ? null : children;
}
