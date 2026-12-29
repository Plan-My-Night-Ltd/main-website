import { nightMinutes } from "@/lib/format";
import type { Answers } from "@/lib/plan/answers";

// No plans in the past (D-51). Everything is London time, whatever the phone says, and
// a night runs past midnight: "00:00" on Friday's night is the end of Friday.

/** The moment in London: the calendar date and minutes since midnight. */
export type Now = { date: string; minutes: number };

/** The start times the form offers, in the order of the night. */
export const startTimes = ["18:00", "19:00", "19:30", "20:00", "21:00", "22:00", "23:00", "00:00"];

const leadMinutes = 30; // the soonest a night can start from now
const nightEnds = 1440 + 6 * 60; // 6am: until then, last night is still going

export function londonNow(at: Date = new Date()): Now {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/** Minutes from now until a time on a night (minutes from its midnight; can pass 1440). Negative once it has gone. */
export function minutesUntil(date: string, minutes: number, now: Now = londonNow()): number {
  return (dayNumber(date) - dayNumber(now.date)) * 1440 + minutes - now.minutes;
}

export function hasPassed(date: string, minutes: number, now?: Now): boolean {
  return minutesUntil(date, minutes, now) < 0;
}

/** Whether a new night can still start then: at least 30 minutes away. */
export function canStart(date: string, start: string, now?: Now): boolean {
  return minutesUntil(date, nightMinutes(start), now) >= leadMinutes;
}

/** Whether any of the form's start times are left on a date. */
export function anyStartLeft(date: string, now?: Now): boolean {
  return startTimes.some((t) => canStart(date, t, now));
}

/** The night these answers describe has already begun. */
export function startPassed(a: Pick<Answers, "date" | "start">, now?: Now): boolean {
  return hasPassed(a.date, nightMinutes(a.start), now);
}

/** The whole night has been and gone. */
export function nightOver(date: string, now?: Now): boolean {
  return hasPassed(date, nightEnds, now);
}
