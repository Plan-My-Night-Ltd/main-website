import { platformLabel, type BookingPlatform } from "@/lib/booking/platforms";
import { friendlyTime, venueTypeLabel, weekdayNames } from "@/lib/format";
import { budgetOptions, energyOptions, groupOptions, kindOptions, musicOptions, stopLabel, vibeOptions, type Stop } from "@/lib/plan/answers";
import { shapeLabel, whereLabel } from "@/lib/plan/describe";
import type { VenueType } from "@/lib/types";

// Plain-English names for the codes the database stores.

const find = <T extends { value: unknown; label: string }>(list: T[], v: unknown) => list.find((o) => String(o.value) === String(v));

// Searches saved before the December 2026 questionnaire use these values.
const legacyVibe: Record<string, string> = {
  buzzy: "Buzzy (old)",
  romantic: "Romantic (old)",
  glamorous: "Glamorous (old)",
  hidden: "Hidden away (old)",
  relaxed: "Laid-back (old)",
  rowdy: "Rowdy (old)",
  classic: "Old London (old)",
  views: "Views (old)",
};
const legacyMusic: Record<string, string> = {
  "house-techno": "House and techno (old)",
  "hiphop-rnb": "Hip-hop and R&B (old)",
  "live-jazz": "Live music and jazz (old)",
  "pop-throwbacks": "Pop and throwbacks (old)",
  any: "Not fussed",
};

export const label = {
  group: (k: string | null | undefined) => (k ? (find(groupOptions, k)?.label ?? k) : "Not given"),
  budget: (k: string | number | null | undefined) => {
    const o = find(budgetOptions, k);
    return o ? `${o.label} (${o.hint.toLowerCase()})` : "Not given";
  },
  budgetShort: (k: string | number | null | undefined) => find(budgetOptions, k)?.label ?? "",
  vibe: (k: string) => find(vibeOptions, k)?.label ?? legacyVibe[k] ?? k,
  music: (k: string | null | undefined) => (k ? (find(musicOptions, k)?.label ?? legacyMusic[k] ?? k) : "Not asked"),
  energy: (k: string | null | undefined) => (k ? (find(energyOptions, k)?.label ?? k) : "Not asked"),
  nightKind: (k: string | null | undefined) => (k ? (find(kindOptions, k)?.label ?? k) : "Not given"),
  shape: (k: string) => (k ? shapeLabel(k.split(",") as Stop[]) : "Not given"),
  area: (k: string | null | undefined) => (k ? whereLabel(k) : ""),
  weekday: (isoDow: string | number) => weekdayNames[Number(isoDow) - 1] ?? String(isoDow),
  start: (hhmm: string) => (/^\d{2}:\d{2}$/.test(hhmm) ? friendlyTime(hhmm) : hhmm),
  stop: (k: string | null | undefined) => (k && k in stopLabel ? stopLabel[k as Stop] : "Not set"),
  venueType: (k: string | null | undefined) => (k && k in venueTypeLabel ? venueTypeLabel[k as VenueType] : ""),
  platform: (k: string | null | undefined) => {
    if (!k || k === "none") return "No booking link";
    if (k === "other") return "Other booking page";
    return platformLabel[k as BookingPlatform] ?? k;
  },
  /** Where a click went: a booking platform, or the venue's website, or Google Maps. */
  destination: (k: string) => (k === "website" ? "Venue website" : k === "maps" ? "Maps" : k === "instagram" ? "Instagram" : label.platform(k)),
  source: (k: string) => ({ plan: "Plan: Book button", plan_time: "Plan: table time", venue: "Venue page" })[k] ?? k,
  kind: (k: string) => ({ book: "Booking page", website: "Website", maps: "Maps", instagram: "Instagram" })[k] ?? k,
  provider: (k: string) => ({ google: "Google", apple: "Apple", email: "Email" })[k] ?? k,
};

export { day, dayTime, num, pct } from "@/components/control-center/fmt";
