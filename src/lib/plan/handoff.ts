import type { Stop } from "@/lib/plan/answers";

// Hand-offs between the chat, which lives in the /plan layout, and the plan page
// under it. Plain module state: both run in the same browser tab, and nothing here
// needs to survive a reload.

/** Stop -> venue slug. */
export type StopVenues = Partial<Record<Stop, string>>;

/** What the plan page is showing right now. */
export type PlanSnapshot = {
  planKey: string; // the night as the guest has it, swipes included
  venues: StopVenues;
  booked: string[]; // venue slugs marked as booked
  nightDate: string;
  partySize: number;
};

let snapshot: PlanSnapshot | null = null;
let updating = false;
let quiet = false;
let pending: { from: StopVenues; reply?: string } | null = null;

export function publishPlan(s: PlanSnapshot): void {
  snapshot = s;
}

export function shownPlan(): PlanSnapshot | null {
  return snapshot;
}

/**
 * The chat is about to move the page to a changed plan: the loading state says
 * "Updating your night…", and the new plan highlights the stops that changed.
 */
export function beginUpdate(reply?: string): void {
  updating = true;
  pending = snapshot ? { from: snapshot.venues, reply } : null;
}

/** For plan/[id]/loading.tsx: is this the chat's change coming in? */
export function isUpdating(): boolean {
  return updating;
}

/** The next plan to load shows no loading glass: arriving from sign-in (spec 12.2). */
export function loadQuietly(): void {
  quiet = true;
}

/** For plan/[id]/loading.tsx. */
export function isQuiet(): boolean {
  return quiet;
}

/** The new plan is on screen. */
export function endUpdate(): void {
  updating = false;
  quiet = false;
}

/** The venues before the chat's change, and its reply. Once only. */
export function takeUpdate(): { from: StopVenues; reply?: string } | null {
  const p = pending;
  pending = null;
  return p;
}
