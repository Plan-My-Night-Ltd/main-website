import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { londonToday } from "@/lib/format";
import { decodeAnswers } from "@/lib/plan/answers";
import { buildPlan } from "@/lib/plan/build";
import { icsFile, nightEvent, type CalendarStop } from "@/lib/plan/calendar";
import { searchKey } from "@/lib/plan/describe";
import { isSharedLink, sharePath } from "@/lib/plan/share";
import { authConfigured } from "@/lib/supabase/env";
import { serverSupabase } from "@/lib/supabase/server";
import { listAreas, planCandidates } from "@/lib/venues";

// The night as an .ics file, for Apple Calendar (spec 8.5). The plan id pins every
// venue the guest chose, so this is the night they see. Only for people who can see
// the plan: signed in, or on a valid shared link (?s=).
export async function GET(request: NextRequest, ctx: RouteContext<"/plan/[id]/calendar.ics">) {
  const { id } = await ctx.params;
  const answers = decodeAnswers(id);
  if (!answers) return new Response("Not found", { status: 404 });

  if (authConfigured && !isSharedLink(id, request.nextUrl.searchParams.get("s"))) {
    const supabase = await serverSupabase();
    const user = supabase ? (await supabase.auth.getUser()).data.user : null;
    if (!user) return new Response("Sign in to add this night to your calendar.", { status: 401 });
  }

  const plan = buildPlan(answers, await planCandidates(answers), listAreas(), londonToday());
  const stops: CalendarStop[] = plan.stops.flatMap((s) =>
    s.venue && s.leave !== undefined ? [{ label: s.label, venue: s.venue, arrive: s.arrive, leave: s.leave, untilLate: s.untilLate }] : [],
  );
  if (stops.length === 0) return new Response("Nothing to add yet.", { status: 404 });

  const event = nightEvent(answers.date, stops, new URL(sharePath(id), request.nextUrl.origin).href);
  // Same search, same event: a later swap updates it rather than adding another.
  const uid = `${createHash("sha256").update(searchKey(answers)).digest("hex").slice(0, 24)}@planmynights.co.uk`;
  const sequence = Math.floor(Date.now() / 1000);
  return new Response(icsFile(event, uid, sequence), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="your-night.ics"',
      "Cache-Control": "private, no-store",
    },
  });
}
