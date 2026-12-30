"use client";

import Link from "next/link";

// The heart on a venue (spec 8.6). Saves it to the person's Favourites; signed-out
// guests are sent to create an account first. State lives with the caller so every heart for the
// same venue (tile and pop-up) agrees.
export function HeartButton({
  name,
  saved,
  onToggle,
  signedIn,
  loginHref,
  size = "sm",
}: {
  name: string;
  saved: boolean;
  onToggle: () => void;
  signedIn: boolean;
  loginHref: string;
  size?: "sm" | "lg";
}) {
  const box = size === "lg" ? "size-11 border border-white/35 hover:border-white" : "size-9 bg-black/50 backdrop-blur hover:bg-black/70";
  const icon = (
    <svg aria-hidden viewBox="0 0 24 24" className={`size-[18px] ${saved ? "motion-safe:animate-[pmn-pop_320ms_ease-out]" : ""}`}>
      <path
        d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z"
        fill={saved ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
  const cls = `relative z-10 inline-flex shrink-0 items-center justify-center rounded-full text-white transition-colors ${box}`;
  if (!signedIn) {
    return (
      <Link href={loginHref} className={cls} aria-label={`Create an account to save ${name} to your favourites`}>
        {icon}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onToggle} aria-pressed={saved} aria-label={`${saved ? "Remove" : "Save"} ${name} ${saved ? "from" : "to"} your favourites`} className={cls}>
      {icon}
    </button>
  );
}
