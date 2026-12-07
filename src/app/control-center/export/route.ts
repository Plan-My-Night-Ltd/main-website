import type { SupabaseClient } from "@supabase/supabase-js";
import {
  call,
  parseRange,
  ranges,
  sessionEmail,
  sinceFor,
  type AdminUser,
  type Bookings,
  type Catalogue,
  type Count,
  type Overview,
  type Preferences,
  type Traffic,
} from "@/app/control-center/data";
import { label } from "@/components/control-center/labels";
import { isAdminEmail } from "@/lib/admin";
import { serverSupabase } from "@/lib/supabase/server";

// CSV downloads for the Control Center, one per tab:
//   ?type=overview | people | preferences | traffic | bookings | venues
// plus ?type=mailing-list. Tabs with a date range take ?range=7|30|90|all, like the
// page; without one, bookings exports all time (the "Download all" link).
// Anyone but the admin gets a 404, same as the pages.

type Cell = string | number | boolean | null | undefined;
type Rows = Cell[][];

function csv(rows: Rows): string {
  const cell = (v: Cell) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheets running it as a formula
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** Several tables in one file: each under its own title, with a blank line between. */
function sections(...parts: { title: string; rows: Rows }[]): Rows {
  return parts.flatMap((p, i) => [...(i ? [[]] : []), [p.title], ...p.rows]);
}

const share = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}%` : "");

class ExportError extends Error {}

async function load<T>(supabase: SupabaseClient, fn: string, args?: Record<string, unknown>): Promise<T> {
  const res = await call<T>(supabase, fn, args);
  if (res.error !== null) throw new ExportError(res.error);
  return res.data;
}

const builders: Record<string, (supabase: SupabaseClient, since: string | null, rangeLabel: string) => Promise<Rows>> = {
  async overview(supabase, since, rangeLabel) {
    const o = await load<Overview>(supabase, "admin_overview", { p_since: since });
    return sections(
      {
        title: `Headline numbers (${rangeLabel.toLowerCase()})`,
        rows: [
          ["Metric", "Value"],
          ["New sign-ups", o.users_new],
          ["Accounts in total", o.users_total],
          ["Searches", o.searches],
          ["People who searched", o.searchers],
          ["Nights planned", o.nights_planned],
          ["Active people", o.active_users],
          ["Returning people", o.returning_active],
          ["Clicks to venues", o.clicks],
          ["Clicks to booking pages", o.booking_clicks],
          ["People who clicked through", o.clickers],
          ["Clicks from signed-out visitors", o.anonymous_clicks],
          ["Marked as booked", o.bookings],
          ["Covers", o.covers],
          ["People who booked", o.bookers],
          ["Upcoming booked nights", o.upcoming_bookings],
          ["On the mailing list (all time)", o.opted_in],
          ["Ever came back on another day (all time)", o.returning_total],
          ["Ever used the planner (all time)", o.ever_active],
        ],
      },
      {
        title: "How people sign up",
        rows: [
          ["Signed up with", "New accounts"],
          ...Object.entries(o.providers)
            .sort((a, b) => b[1] - a[1])
            .map(([k, n]) => [label.provider(k), n]),
        ],
      },
      {
        title: "Day by day",
        rows: [
          ["Day", "Sign-ups", "Searches", "Clicks to venues", "Marked as booked"],
          ...(o.series ?? []).map((p) => [p.day, p.signups, p.searches, p.clicks, p.bookings]),
        ],
      },
    );
  },

  async people(supabase) {
    const data = await load<AdminUser[]>(supabase, "admin_users");
    return [
      ["Name", "Email", "Signed up with", "Signed up", "Last sign-in", "Email confirmed", "Emails opt-in", "Searches", "Nights planned", "Days active", "Returning", "Last active", "Clicks", "Bookings", "Usual area", "Usual budget", "Usual group", "Average party size"],
      ...data.map((u) => [
        u.name, u.email, label.provider(u.provider), u.signed_up_at, u.last_sign_in_at, u.confirmed,
        u.marketing_opt_in === null ? "not asked" : u.marketing_opt_in, u.searches, u.nights_planned, u.days_active, u.returned,
        u.last_active_on, u.clicks, u.bookings, label.area(u.usual_area), label.budgetShort(u.usual_budget),
        u.usual_group ? label.group(u.usual_group) : "", u.avg_party_size,
      ]),
    ];
  },

  async "mailing-list"(supabase) {
    const data = await load<AdminUser[]>(supabase, "admin_users");
    return [["Name", "Email", "Signed up"], ...data.filter((u) => u.marketing_opt_in).map((u) => [u.name, u.email, u.signed_up_at])];
  },

  // Every answer to every question, for all searches and for nights that got booked.
  async preferences(supabase, since) {
    const [all, booked] = await Promise.all([
      load<Preferences>(supabase, "admin_preferences", { p_since: since, p_booked_only: false }),
      load<Preferences>(supabase, "admin_preferences", { p_since: since, p_booked_only: true }),
    ]);
    const questions: { title: string; key: keyof Omit<Preferences, "total">; name: (k: string) => string }[] = [
      { title: "Who it's for", key: "group", name: label.group },
      { title: "Shape of the night", key: "shape", name: label.shape },
      { title: "Budget per head", key: "budget", name: (k) => label.budget(k) },
      { title: "Group size", key: "party", name: (k) => (k === "Just one" ? k : `${k} people`) },
      { title: "Music", key: "music", name: label.music },
      { title: "Vibes", key: "vibes", name: label.vibe },
      { title: "Area", key: "area", name: label.area },
      { title: "Night of the week", key: "weekday", name: (k) => label.weekday(k) },
      { title: "Start time", key: "start", name: label.start },
      { title: "How far ahead they plan", key: "lead", name: (k) => k },
    ];
    const n = (counts: Count[], key: string) => counts.find((c) => (c.key ?? "") === key)?.n ?? 0;
    return [
      ["Question", "Answer", "All searches", "Share of all", "Nights that got booked", "Share of booked"],
      ...questions.flatMap((q) => {
        const keys = [...new Set([...all[q.key], ...booked[q.key]].map((c) => c.key ?? ""))];
        return keys
          .map((k) => ({ k, a: n(all[q.key], k), b: n(booked[q.key], k) }))
          .sort((x, y) => y.a - x.a || y.b - x.b)
          .map(({ k, a, b }) => [q.title, q.name(k), a, share(a, all.total), b, share(b, booked.total)]);
      }),
      ["Total searches", "", all.total, "", booked.total, ""],
    ];
  },

  async traffic(supabase, since) {
    const t = await load<Traffic>(supabase, "admin_traffic", { p_since: since });
    return sections(
      {
        title: "By venue",
        rows: [
          ["Venue", "Type", "Area", "Books through", "Clicks", "To booking page", "People", "Booked", "Covers", "Booked per click"],
          ...t.venues.map((v) => [
            v.name, label.venueType(v.type), label.area(v.area), v.platform ? label.platform(v.platform) : "",
            v.clicks, v.book_clicks, v.people, v.bookings, v.covers, share(v.bookings, v.clicks),
          ]),
        ],
      },
      {
        title: "By booking site",
        rows: [
          ["Sent to", "Clicks", "Share", "People", "Booked"],
          ...t.destinations.map((d) => [label.destination(d.key), d.clicks, share(d.clicks, t.clicks), d.people, d.bookings]),
        ],
      },
      {
        title: "Where the click happened",
        rows: [["Source", "Clicks"], ...t.sources.map((s) => [label.source(s.key), s.n])],
      },
      {
        title: "Which stop of the night",
        rows: [["Stop", "Clicks"], ...t.stops.map((s) => [s.key === "none" ? "Venue page (no plan)" : label.stop(s.key), s.clicks])],
      },
      {
        title: "By area",
        rows: [["Area", "Clicks", "Booked"], ...t.areas.map((a) => [label.area(a.key), a.clicks, a.bookings])],
      },
    );
  },

  async bookings(supabase, since) {
    const data = await load<Bookings>(supabase, "admin_bookings", { p_since: since });
    return [
      ["Marked at", "Night", "Name", "Email", "Venue", "Venue type", "Area", "Stop", "Party size", "Books through", "Clicked through first", "Who", "Budget", "Vibes"],
      ...data.list.map((b) => [
        b.created_at, b.night_date, b.name, b.email, b.venue ?? b.venue_slug, label.venueType(b.venue_type), label.area(b.area),
        label.stop(b.stop), b.party_size, b.platform ? label.platform(b.platform) : "", b.after_click,
        b.answers ? label.group(b.answers.group) : "", b.answers ? label.budgetShort(b.answers.budget) : "",
        b.answers?.vibes?.map(label.vibe).join("; ") ?? "",
      ]),
    ];
  },

  async venues(supabase) {
    const c = await load<Catalogue>(supabase, "admin_catalogue");
    return sections(
      {
        title: "Summary",
        rows: [
          ["Metric", "Value"],
          ["Venues in the database", c.total],
          ["Live venues", c.published],
          ["Checked by hand", c.verified],
          ["With a booking link", c.with_booking_url],
          ["Opening hours known", c.with_hours],
          ["With a website", c.with_website],
          ["Walk-ins only", c.walk_ins_only],
          ["Booking details checked", c.enriched],
          ["Last import", c.last_import],
        ],
      },
      {
        title: "By area",
        rows: [["Area", "Live venues", "Checked", "Share checked"], ...c.by_area.map((a) => [label.area(a.key), a.n, a.verified, share(a.verified, a.n)])],
      },
      {
        title: "How live venues take bookings",
        rows: [["Books through", "Venues"], ...c.by_platform.map((p) => [label.platform(p.key), p.n])],
      },
      {
        title: "Type of venue",
        rows: [
          ["Type", "Venues"],
          ...Object.entries(c.by_type)
            .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
            .map(([k, n]) => [label.venueType(k), n ?? 0]),
        ],
      },
    );
  },
};

export async function GET(request: Request) {
  const supabase = await serverSupabase();
  if (!supabase || !isAdminEmail(await sessionEmail(supabase))) return new Response("Not found", { status: 404 });

  const params = new URL(request.url).searchParams;
  const type = params.get("type") ?? "";
  const build = Object.hasOwn(builders, type) ? builders[type] : undefined;
  if (!build) return new Response("Unknown export", { status: 400 });

  // No range given means all time.
  const range = params.has("range") ? parseRange(params.get("range") ?? undefined) : "all";
  const rangeLabel = ranges.find((r) => r.key === range)!.label;
  const stamp = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

  let rows: Rows;
  try {
    rows = await build(supabase, sinceFor(range), rangeLabel);
  } catch (e) {
    if (e instanceof ExportError) return new Response(e.message, { status: 500 });
    throw e;
  }

  const suffix = range === "all" ? "" : `-last-${range}-days`;
  return new Response(csv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="planmynights-${type}${suffix}-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
