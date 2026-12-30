"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { BottomSheet } from "@/components/bottom-sheet";
import { askChat } from "@/components/plan-chat";
import { button } from "@/components/ui";
import { clock, friendlyTime, nightMinutes } from "@/lib/format";
import type { Stop } from "@/lib/plan/answers";
import { hasPassed } from "@/lib/plan/past";
import type { Venue } from "@/lib/types";

// The plan's booking pop-ups: "Did you book it?" when the guest comes back from a
// booking page (spec 13.4, D-50), Modify booking (13.6), and the warning when a new
// time leaves another stop that no longer works.

const time = (minutes: number) => friendlyTime(clock(minutes));
const pill = "inline-flex min-h-11 items-center rounded-full border border-white/35 px-5 text-[0.9375rem] hover:border-white disabled:opacity-40";

/** Times around the one planned, plus "Other time". Only times still to come (D-51). */
function TimeChoice({
  date,
  around,
  earliest,
  disabled,
  onPick,
}: {
  date: string;
  around: number; // minutes on the night
  earliest: number; // when the stop before allows it
  disabled?: boolean;
  onPick: (hhmm: string) => void;
}) {
  const [other, setOther] = useState(false);
  const [draft, setDraft] = useState("");
  const [passed, setPassed] = useState(false);
  const chips = [-60, -30, 30, 60, 75, 90, 120].map((d) => around + d).filter((m) => m >= earliest && m < 1440 + 300 && !hasPassed(date, m));

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{2}:\d{2}$/.test(draft)) return;
    if (hasPassed(date, nightMinutes(draft))) setPassed(true);
    else onPick(draft);
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {chips.map((m) => (
          <button key={m} type="button" disabled={disabled} onClick={() => onPick(clock(m))} className={pill}>
            {time(m)}
          </button>
        ))}
        {!other && (
          <button type="button" disabled={disabled} onClick={() => setOther(true)} className={pill}>
            Other time
          </button>
        )}
      </div>
      {other && (
        <form onSubmit={onSubmit} className="mt-4 flex flex-wrap items-center gap-3">
          <label htmlFor="booked-time" className="text-sm text-ash">
            Booked for
          </label>
          <input
            id="booked-time"
            type="time"
            required
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setPassed(false);
            }}
            className="min-h-11 rounded-full border border-white/35 bg-transparent px-4 text-white focus:border-white focus:outline-none"
          />
          <button type="submit" disabled={disabled || !draft} className="min-h-11 rounded-full bg-white px-5 text-sm text-black hover:bg-stone disabled:opacity-40">
            Use this time
          </button>
        </form>
      )}
      {passed && (
        <p role="alert" className="mt-3 text-sm text-danger">
          That time has passed. Pick a new time.
        </p>
      )}
    </div>
  );
}

const NotSaved = () => (
  <p role="alert" className="mt-3 text-sm text-danger">
    Didn&apos;t save. Try again.
  </p>
);

/**
 * "Did you book it?" (D-50): at the time we suggested, at another time, or no table. Somewhere
 * that might not need a booking also offers walking in (D-57). Closing it means not yet.
 */
export function DidYouBook({
  stop,
  venue,
  date,
  arrive,
  earliest,
  signedIn,
  loginHref,
  onBooked,
  onWalkIn,
  onNoTable,
  onClose,
}: {
  stop: Stop;
  venue: Venue;
  date: string;
  arrive: number;
  earliest: number;
  signedIn: boolean;
  loginHref: string;
  onBooked: (hhmm: string) => Promise<boolean>;
  onWalkIn?: () => void;
  onNoTable: () => void;
  onClose: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function book(hhmm: string) {
    setSaving(true);
    setFailed(false);
    const ok = await onBooked(hhmm);
    setSaving(false);
    if (!ok) setFailed(true);
  }
  return (
    <BottomSheet label={`Did you book ${venue.name}?`} onClose={onClose}>
      <h2 className="pr-10 font-display text-2xl font-light">Did you book {venue.name}?</h2>
      <div className="mt-6 grid gap-3">
        {signedIn ? (
          <>
            <button type="button" onClick={() => book(clock(arrive))} disabled={saving} className={button.light}>
              {saving ? "Saving…" : `Yes, at ${time(arrive)}`}
            </button>
            {choosing ? (
              <div className="py-2">
                <p className="mb-3 text-sm text-ash">What time did you book?</p>
                <TimeChoice date={date} around={arrive} earliest={earliest} disabled={saving} onPick={book} />
              </div>
            ) : (
              <button type="button" onClick={() => setChoosing(true)} disabled={saving} className={button.ghost}>
                Yes, at a different time
              </button>
            )}
          </>
        ) : (
          <Link href={loginHref} className={button.light}>
            Create an account to mark it booked
          </Link>
        )}
        <button type="button" onClick={onNoTable} disabled={saving} className={button.ghost}>
          {stop === "club" ? "Couldn't get tickets" : "Couldn't get a table"}
        </button>
        {onWalkIn && (
          <button type="button" onClick={onWalkIn} disabled={saving} className={button.ghost}>
            No booking, we&apos;ll walk in
          </button>
        )}
      </div>
      {failed && <NotSaved />}
      <button type="button" onClick={onClose} className="mt-5 text-sm text-ash underline underline-offset-4 hover:text-white">
        Not yet
      </button>
    </BottomSheet>
  );
}

/**
 * Modify booking (spec 13.6): changes are made with the venue; here the guest tells us
 * the new time (quick buttons around the booked time, or a message to the chat), or that
 * they cancelled, which unbooks the stop and opens its swap tiles.
 */
export function ModifyBooking({
  what,
  venue,
  date,
  arrive,
  earliest,
  chat,
  onTime,
  onCancelled,
  onClose,
}: {
  what: string; // the stop's heading, in lower case: "dinner", "pub"
  venue: Venue;
  date: string;
  arrive: number;
  earliest: number;
  chat: boolean;
  onTime: (hhmm: string) => Promise<boolean>;
  onCancelled: () => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function move(hhmm: string) {
    setSaving(true);
    setFailed(false);
    const ok = await onTime(hhmm);
    setSaving(false);
    if (!ok) setFailed(true);
  }
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onClose();
    askChat({ text: `I've changed my ${what} booking at ${venue.name}: ${text}` });
  }
  return (
    <BottomSheet label={`Modify booking at ${venue.name}`} onClose={onClose}>
      <p className="text-xs tracking-[0.25em] text-ash">MODIFY BOOKING</p>
      <p className="mt-3 pr-8 text-[1.0625rem] leading-relaxed font-light text-white/90">
        Booking changes are made with {venue.name} directly. Once you have changed it with them, tell me the new time and I will update
        your plan.
      </p>
      <p className="mt-6 mb-3 text-sm text-ash">Booked for {time(arrive)}. New time:</p>
      <TimeChoice date={date} around={arrive} earliest={earliest} disabled={saving} onPick={move} />
      {failed && <NotSaved />}
      {chat && (
        <form onSubmit={onSubmit} className="mt-5">
          <div className="flex items-center gap-2 rounded-full border border-white/25 bg-black/40 py-1.5 pr-1.5 pl-5 focus-within:border-white/60">
            <label htmlFor="modify-booking" className="sr-only">
              Tell us what changed
            </label>
            <input
              id="modify-booking"
              value={draft}
              maxLength={500}
              autoComplete="off"
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Or say what changed"
              className="min-w-0 flex-1 border-0 bg-transparent py-2 text-white placeholder:text-ash focus:outline-none"
            />
            <button type="submit" className="shrink-0 rounded-full bg-white px-4 py-2 text-sm text-black hover:bg-stone">
              Send
            </button>
          </div>
        </form>
      )}
      <button type="button" onClick={onCancelled} className="mt-6 text-sm text-white underline underline-offset-4 hover:no-underline">
        I cancelled it, pick somewhere else
      </button>
    </BottomSheet>
  );
}

/** A new booking time has moved the night, and another stop no longer works (D-50). */
export function ShiftWarning({
  title,
  lines,
  action,
  onClose,
}: {
  title: string;
  lines: string[];
  action?: ReactNode; // e.g. Swap drinks
  onClose: () => void;
}) {
  return (
    <BottomSheet label={title} onClose={onClose}>
      <h2 className="pr-10 font-display text-2xl font-light">{title}</h2>
      <p className="mt-3 text-ash">We&apos;ve moved the rest of your night to fit, but something needs a look:</p>
      <ul className="mt-4 space-y-2">
        {lines.map((l) => (
          <li key={l} className="leading-relaxed font-light text-white/90">
            {l}
          </li>
        ))}
      </ul>
      <div className="mt-6 grid gap-3">
        {action}
        <button type="button" onClick={onClose} className={action ? button.ghost : button.light}>
          {action ? "Leave it for now" : "OK"}
        </button>
      </div>
    </BottomSheet>
  );
}
