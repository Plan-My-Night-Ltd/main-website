"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// The bar along the bottom on phones (spec 8.7): My nights, Plan (centre, the main
// action and easiest for a thumb), Favourites. No Profile tab (the initials top right
// handle the account) and no Home tab (the logo goes home). Computers keep the top menu.
// It sits clear of the iPhone home indicator; --bottom-nav in globals.css is its height.
export function BottomNav() {
  const pathname = usePathname();
  if (pathname.startsWith("/control-center")) return null;
  const on = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-[25] border-t border-line bg-black/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md sm:hidden"
    >
      <ul className="grid h-16 grid-cols-3 items-center">
        <Tab href="/account" label="My nights" active={on("/account")}>
          <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />
        </Tab>
        <li className="flex justify-center">
          <Link
            href="/plan"
            aria-current={on("/plan") ? "page" : undefined}
            className="-mt-5 inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 text-[0.9375rem] tracking-wide text-black shadow-[0_6px_24px_rgba(0,0,0,0.6)] transition-transform active:scale-95"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            Plan
          </Link>
        </li>
        <Tab href="/favourites" label="Favourites" active={on("/favourites")}>
          <path d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z" />
        </Tab>
      </ul>
    </nav>
  );
}

function Tab({ href, label, active, children }: { href: string; label: string; active: boolean; children: ReactNode }) {
  return (
    <li>
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={`flex flex-col items-center gap-1 py-1 text-xs tracking-wide transition-colors ${active ? "text-white" : "text-ash hover:text-white"}`}
      >
        <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          {children}
        </svg>
        {label}
      </Link>
    </li>
  );
}
