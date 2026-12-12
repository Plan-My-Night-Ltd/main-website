"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

// "Mark as booked" under each stop. The plan holds whether it's booked (a booked stop
// locks, spec 12.6), so this only shows it and asks for the change. Once booked it
// reads "Booked", with a small Undo that unlocks the stop again. Signed-out friends on
// a shared plan are sent to sign in first.
export function BookedToggle({
  booked,
  onChange,
  signedIn,
  loginHref,
  canUndo = true,
}: {
  booked: boolean;
  onChange: (booked: boolean) => Promise<boolean>; // whether it saved
  signedIn: boolean;
  loginHref: string;
  canUndo?: boolean; // not on a confirmed night: "Make changes" comes first
}) {
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const base = "inline-flex min-h-11 items-center gap-2 rounded-full border px-5 text-[0.9375rem] tracking-wide transition-colors";

  if (!signedIn) {
    return (
      <Link href={loginHref} className={`${base} border-white/35 text-white hover:border-white`}>
        Mark as booked
      </Link>
    );
  }

  function change(next: boolean) {
    setFailed(false);
    startTransition(async () => {
      if (!(await onChange(next))) setFailed(true);
    });
  }

  return (
    <span className="inline-flex items-center gap-3">
      {booked ? (
        <>
          <span className={`${base} border-white bg-white/10 text-white`}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
              <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Booked
          </span>
          {canUndo && (
            <button
              type="button"
              onClick={() => change(false)}
              disabled={pending}
              className="min-h-11 px-1 text-sm text-ash underline underline-offset-4 hover:text-white disabled:opacity-40"
            >
              Undo
            </button>
          )}
        </>
      ) : (
        <button
          type="button"
          onClick={() => change(true)}
          disabled={pending}
          className={`${base} border-white/35 text-white hover:border-white disabled:opacity-60`}
        >
          Mark as booked
        </button>
      )}
      {failed && (
        <span className="text-sm text-danger" role="alert">
          Didn&apos;t save. Try again.
        </span>
      )}
    </span>
  );
}
