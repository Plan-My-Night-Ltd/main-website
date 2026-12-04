import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { curateNight } from "@/lib/ai/curate";
import { decodeAnswers } from "@/lib/plan/answers";
import { safeNext } from "@/lib/safe-next";
import { serverSupabase } from "@/lib/supabase/server";

// Where Google sign-in and emailed links (confirm account, reset password) land.
// Exchanges the code or token for a session cookie, then sends the person on.
// When they're on their way to a plan (signed up from the plan pop-up), Claude
// curates it here, while the browser is still on its way back from Google or the
// email, so the plan opens with its picks ready. AI never runs before this point.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const next = safeNext(searchParams.get("next"));
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  const supabase = await serverSupabase();
  if (supabase) {
    const { error } = code
      ? await supabase.auth.exchangeCodeForSession(code)
      : tokenHash && type
        ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
        : { error: new Error("missing code") };
    if (!error) {
      const planKey = /^\/plan\/([A-Za-z0-9_-]+)$/.exec(next.split("?")[0])?.[1];
      const answers = planKey ? decodeAnswers(planKey) : null;
      const user = answers ? (await supabase.auth.getUser()).data.user : null;
      if (answers && user) await curateNight(user.id, answers, 4500);
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=link`);
}
