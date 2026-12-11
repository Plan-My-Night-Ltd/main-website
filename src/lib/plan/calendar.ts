import { clock, friendlyTime, longDate } from "@/lib/format";
import { stopLabel, type Stop } from "@/lib/plan/answers";
import type { Venue } from "@/lib/types";

// "Add to calendar" (spec 8.5): the whole night as one event, from the first stop to
// the end of the last, with every stop, time, address and booking link in the notes.
// Google and Outlook take a link; Apple Calendar takes an .ics file
// (app/plan/[id]/calendar.ics). Times are London time.

export type CalendarStop = { stop: Stop; venue: Venue; arrive: number; leave: number; untilLate?: boolean };

export type NightEvent = {
  title: string;
  date: string; // YYYY-MM-DD, the night
  start: number; // minutes from midnight on the night; can pass 1440
  end: number;
  location: string;
  description: string;
};

export function nightEvent(date: string, stops: CalendarStop[], planUrl: string): NightEvent {
  const first = stops[0];
  const last = stops[stops.length - 1];
  const lines = stops.map((s) => {
    const until = s.untilLate ? "late" : friendlyTime(clock(s.leave));
    const book = s.venue.bookingUrl ?? s.venue.websiteUrl;
    return [
      `${friendlyTime(clock(s.arrive))} to ${until}: ${stopLabel[s.stop]} at ${s.venue.name}`,
      s.venue.address,
      book && `Book: ${book}`,
    ]
      .filter(Boolean)
      .join("\n");
  });
  return {
    title: stops.length === 1 ? `${stopLabel[first.stop]} at ${first.venue.name}` : `Night out: ${stops.map((s) => s.venue.name).join(", ")}`,
    date,
    start: first.arrive,
    // "Until late" has no set end: the calendar runs to the venue's closing time.
    end: Math.max(last.leave, first.arrive + 60),
    location: [first.venue.name, first.venue.address].filter(Boolean).join(", "),
    description: [`Your night on ${longDate(date)}, planned on PlanMyNights.`, ...lines, `The plan: ${planUrl}`].join("\n\n"),
  };
}

/** "20261212T193000" for a time on the night; minutes past 1440 roll into the next day. */
function stamp(date: string, minutes: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + minutes * 60_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}T${p(t.getUTCHours())}${p(t.getUTCMinutes())}00`;
}

/** "2026-12-12T19:30:00", for Outlook. */
function isoLocal(date: string, minutes: number): string {
  const s = stamp(date, minutes);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:00`;
}

export function googleCalendarUrl(e: NightEvent): string {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: e.title,
    dates: `${stamp(e.date, e.start)}/${stamp(e.date, e.end)}`,
    ctz: "Europe/London",
    details: e.description,
    location: e.location,
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

export function outlookCalendarUrl(e: NightEvent): string {
  const q = new URLSearchParams({
    path: "/calendar/action/compose",
    rru: "addevent",
    subject: e.title,
    startdt: isoLocal(e.date, e.start),
    enddt: isoLocal(e.date, e.end),
    body: e.description,
    location: e.location,
  });
  return `https://outlook.live.com/calendar/0/deeplink/compose?${q}`;
}

function icsText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

// Lines longer than 75 octets are folded, as the format requires.
function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = ` ${rest.slice(74)}`;
  }
  out.push(rest);
  return out.join("\r\n");
}

/**
 * An .ics file for Apple Calendar (and anything else). `uid` stays the same for one
 * search, and `sequence` goes up each time, so adding it again after a swap updates the
 * event rather than adding a second one, in calendars that honour that.
 */
export function icsFile(e: NightEvent, uid: string, sequence: number): string {
  const now = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PlanMyNights//Your night//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `SEQUENCE:${sequence}`,
    `DTSTAMP:${now}`,
    `DTSTART;TZID=Europe/London:${stamp(e.date, e.start)}`,
    `DTEND;TZID=Europe/London:${stamp(e.date, e.end)}`,
    `SUMMARY:${icsText(e.title)}`,
    `LOCATION:${icsText(e.location)}`,
    `DESCRIPTION:${icsText(e.description)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .map(fold)
    .join("\r\n");
}
