import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { curateNight } from "@/lib/ai/curate";
import { decodeAnswers } from "@/lib/plan/answers";
import { safeNext } from "@/lib/safe-next";
import { serverSupabase } from "@/lib/supabase/server";

// Where Google and Apple sign-in and emailed links (confirm account, reset password)
// land. Exchanges the code or token for a session cookie, then sends the person on.
// When they're on their way to a plan (signed up from the plan pop-up), Claude
// curates it here, while the browser is still on its way back from Google or the
// email, so the plan opens with its picks ready. AI never runs before this point.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const next = safeNext(searchParams.get("next"));
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const provider = searchParams.get("provider"); // set by AuthForm for Google and Apple

  // Supabase sends Google or Apple's refusal here as ?error=…&error_description=….
  const refused = searchParams.get("error_description") ?? searchParams.get("error");
  const supabase = refused ? null : await serverSupabase();
  if (supabase) {
    const { error } = code
      ? await supabase.auth.exchangeCodeForSession(code)
      : tokenHash && type
        ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
        : { error: new Error("missing code") };
    if (!error) {
      const planKey = /^\/plan\/([A-Za-z0-9_-]+)$/.exec(next.split("?")[0])?.[1];
      const answers = planKey ? decodeAnswers(planKey) : null;
      // consent=1: they ticked "18 or over, privacy policy" on the sign-up form.
      // Email sign-ups were stamped when the account was made; this covers Google and Apple.
      const consent = searchParams.get("consent") === "1";
      const user = answers || consent ? (await supabase.auth.getUser()).data.user : null;
      await Promise.all([
        consent && user
          ? supabase
              .from("profiles")
              .update({ privacy_accepted_at: new Date().toISOString() })
              .eq("id", user.id)
              .is("privacy_accepted_at", null)
          : null,
        answers && user ? curateNight(user.id, answers, 3500) : null,
      ]);
      return NextResponse.redirect(`${origin}${next}`);
    }
    console.error("[auth] callback failed", provider ?? "link", error.message);
  } else if (refused) {
    console.error("[auth] provider refused", provider, refused);
  }

  // Back to where they started, saying what didn't work (spec 12.3). From the plan
  // pop-up that's the plan itself, so the night isn't lost on the way.
  const kind = provider === "apple" || provider === "google" ? provider : "link";
  if (kind !== "link" && next.startsWith("/plan/")) {
    const url = new URL(next, origin);
    url.searchParams.set("auth_error", kind);
    return NextResponse.redirect(url);
  }
  // Google or Apple from the sign-up form (consent=1) goes back there; an old link means they have an account.
  const page = kind !== "link" && searchParams.get("consent") === "1" ? "signup" : "login";
  return NextResponse.redirect(`${origin}/${page}?error=${kind}&next=${encodeURIComponent(next)}`);
}
