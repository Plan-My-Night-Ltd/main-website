"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { button } from "@/components/ui";
import type { AuthError } from "@/lib/auth-errors";
import { loadQuietly } from "@/lib/plan/handoff";
import { browserSupabase } from "@/lib/supabase/client";

type Mode = "login" | "signup";
type Provider = "google" | "apple";

// Apple needs a paid Apple Developer account and setup in Supabase, so its button
// only shows once NEXT_PUBLIC_APPLE_SIGN_IN=true says that's done.
const appleEnabled = process.env.NEXT_PUBLIC_APPLE_SIGN_IN === "true";
const providerName: Record<Provider, string> = { google: "Google", apple: "Apple" };

const field =
  "mt-2 w-full border-0 border-b border-white/30 bg-transparent px-0 py-2.5 text-white placeholder:text-ash focus:border-white focus:outline-none";

type Props = {
  mode: Mode;
  next: string;
  error?: AuthError;
  /** When given, the "Create an account" link on sign-in switches mode in place (used by the sign-up pop-up). */
  onSwitchMode?: (mode: Mode) => void;
  /** Runs once signed in, before going on to `next` (the plan pop-up uses it to have Claude curate the night). */
  onSignedIn?: () => Promise<unknown>;
};

const consentText = "Tick the box to confirm you're 18 or over and accept the privacy policy.";

const errorText: Record<AuthError, string> = {
  link: "That link has expired or was already used. Sign in again, or request a new link.",
  apple: "Apple sign-in didn't work. Try again, or use Google or email.",
  google: "Google sign-in didn't work. Try again, or use Apple or email.",
};

export function AuthForm({ mode, next, error: initialError, onSwitchMode, onSignedIn }: Props) {
  const router = useRouter();
  const supabase = browserSupabase();
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(initialError ? errorText[initialError] : null);
  const [checkEmail, setCheckEmail] = useState<string | null>(null);
  const [existing, setExisting] = useState(false); // signed up with an email that has an account
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null); // signed in before confirming
  // Sign-up consent (UK GDPR): 18 or over, and the privacy policy. It gates Google and
  // Apple as well as email, and /auth/callback records it (consent=1).
  const [agreed, setAgreed] = useState(false);
  const consent = useRef<HTMLInputElement>(null);
  const signup = mode === "signup";

  // The provider rides along so a failed sign-in can say which one didn't work.
  const callback = (path: string, provider?: Provider) =>
    `${window.location.origin}/auth/callback?next=${encodeURIComponent(path)}${provider ? `&provider=${provider}` : ""}${signup ? "&consent=1" : ""}`;

  /** False, with a prompt to tick the box, when signing up without it. */
  function consented(): boolean {
    if (!signup || agreed) return true;
    setError(consentText);
    consent.current?.focus();
    return false;
  }

  // Coming back to this page with the browser's Back button (say, from Apple's page
  // after an error) restores it exactly as it was left, buttons greyed out mid-sign-in.
  // Make them usable again (spec 12.3).
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(false);
      setPreparing(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // Signed in: give onSignedIn a moment (it has its own time limit), then go on whatever happens.
  async function goOn() {
    if (onSignedIn) {
      setPreparing(true);
      await onSignedIn().catch(() => undefined);
    }
    // Straight to the plan, without the loading glass (spec 12.2).
    if (next.startsWith("/plan/")) loadQuietly();
    router.push(next);
    router.refresh();
  }

  const notConnected = "Accounts aren't switched on in this preview yet. They'll work once Supabase is connected.";

  async function withProvider(provider: Provider) {
    if (!supabase) return setError(notConnected);
    if (!consented()) return;
    setBusy(true);
    setError(null);
    const failed = () => {
      setError(`${providerName[provider]} sign-in didn't work. Try again, or use ${provider === "apple" ? "Google" : "Apple"} or email.`);
      setBusy(false);
    };
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo: callback(next, provider) },
      });
      if (error) failed();
    } catch {
      failed();
    }
  }

  async function withEmail(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!supabase) return setError(notConnected);
    if (!consented()) return;
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    setBusy(true);
    setError(null);
    setExisting(false);
    setUnconfirmed(null);
    try {
      await emailSignIn(email, password, String(form.get("name") || "").trim());
    } catch {
      // A dropped connection, say: never leave the buttons greyed out.
      setError("Something went wrong. Check your connection and try again.");
      setBusy(false);
      setPreparing(false);
    }
  }

  async function emailSignIn(email: string, password: string, name: string) {
    if (!supabase) return;
    if (mode === "login") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        const notConfirmed = error.message.toLowerCase().includes("confirm");
        if (notConfirmed) setUnconfirmed(email);
        setError(
          notConfirmed
            ? "Confirm your email first. We sent you a link when you signed up."
            : "That email and password don't match. Check them, or reset your password.",
        );
        setBusy(false);
        return;
      }
      await goOn();
      return;
    }

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: callback(next), data: { full_name: name || undefined, privacy_accepted: true } },
    });
    if (error) {
      setError(
        error.message.toLowerCase().includes("password")
          ? "Use a password of at least 8 characters."
          : "We couldn't create your account. If you already have one, sign in instead.",
      );
      setBusy(false);
      return;
    }
    if (data.session) {
      await goOn();
    } else if (data.user?.identities?.length === 0) {
      // Supabase's answer when the email already has an account: it sends nothing, so
      // "Check your email" would leave them waiting for a message that never comes.
      setExisting(true);
      setBusy(false);
    } else {
      setCheckEmail(email);
      setBusy(false);
    }
  }

  if (checkEmail) {
    return (
      <div className="mt-10 border-t border-line pt-6" role="status">
        <p className="text-xl font-light">Check your email.</p>
        <p className="mt-2 text-ash">
          We sent a link to {checkEmail}. Open it on this device to confirm your account and sign in.
        </p>
        <p className="mt-2 text-ash">Not there after a few minutes? Look in your junk folder, especially with Hotmail or Outlook.</p>
        <ResendLink email={checkEmail} redirectTo={callback(next)} />
        <button
          type="button"
          onClick={() => setCheckEmail(null)}
          className="mt-4 block text-sm text-ash underline underline-offset-4 hover:text-white"
        >
          Use a different email, or Google
        </button>
      </div>
    );
  }

  return (
    <div className="mt-10">
      {signup && (
        <label className="mb-6 flex items-start gap-3 text-sm leading-relaxed text-white/85">
          <input
            ref={consent}
            type="checkbox"
            name="consent"
            checked={agreed}
            onChange={(e) => {
              setAgreed(e.target.checked);
              if (e.target.checked && error === consentText) setError(null);
            }}
            className="mt-1 size-4 shrink-0 accent-white"
          />
          <span>
            I&apos;m 18 or over, and I accept the{" "}
            <Link href="/privacy" target="_blank" className="underline underline-offset-4 hover:text-white">
              privacy policy
            </Link>
            .
          </span>
        </label>
      )}
      {signup && error === consentText && (
        <p className="-mt-3 mb-6 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <div className="space-y-3">
        <button type="button" onClick={() => withProvider("google")} disabled={busy} className={`${button.provider} w-full gap-3`}>
          <GoogleMark />
          Continue with Google
        </button>
        {appleEnabled && (
          <button type="button" onClick={() => withProvider("apple")} disabled={busy} className={`${button.provider} w-full gap-3`}>
            <AppleMark />
            Continue with Apple
          </button>
        )}
      </div>

      <div className="my-8 flex items-center gap-4 text-sm text-ash">
        <span className="h-px flex-1 bg-line" />
        or with email
        <span className="h-px flex-1 bg-line" />
      </div>

      <form onSubmit={withEmail} className="space-y-6">
        {mode === "signup" && (
          <label className="block text-sm">
            Your name
            <input name="name" required autoComplete="name" className={field} />
          </label>
        )}
        <label className="block text-sm">
          Email
          <input name="email" type="email" required autoComplete="email" className={field} />
        </label>
        <label className="block text-sm">
          <span className="flex justify-between">
            Password
            {mode === "login" && (
              <Link href="/forgot-password" className="text-ash hover:text-white">
                Forgot password?
              </Link>
            )}
          </span>
          <input
            name="password"
            type="password"
            required
            minLength={8}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            className={field}
          />
        </label>
        {error && error !== consentText && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
        {unconfirmed && <ResendLink email={unconfirmed} redirectTo={callback(next)} />}
        {existing && (
          <p className="text-sm text-danger" role="alert">
            You already have an account with this email.{" "}
            <SignInInstead next={next} onSwitch={onSwitchMode && (() => onSwitchMode("login"))}>
              Sign in
            </SignInInstead>
            , or{" "}
            <Link href="/forgot-password" className="text-white underline underline-offset-4">
              reset your password
            </Link>
            . If you used Google before, continue with Google.
          </p>
        )}
        <button type="submit" disabled={busy} className={`${button.ghost} w-full`}>
          {preparing ? "Building your night…" : busy ? "One moment…" : mode === "login" ? "Sign in" : "Create account"}
        </button>
      </form>

      {/* Sign-up has its way to sign in under the heading (SignInLine). */}
      {mode === "login" && (
        <p className="mt-8 text-sm text-ash">
          New here?{" "}
          {onSwitchMode ? (
            <button type="button" onClick={() => onSwitchMode("signup")} className="text-white underline underline-offset-4">
              Create an account
            </button>
          ) : (
            <Link href={`/signup?next=${encodeURIComponent(next)}`} className="text-white underline underline-offset-4">
              Create an account
            </Link>
          )}
        </p>
      )}

      {mode === "login" && (
        <p className="mt-4 text-xs leading-relaxed text-ash">
          If you&apos;re new, continuing with Google or Apple creates an account, for people 18 or over, under our{" "}
          <Link href="/privacy" target="_blank" className="underline underline-offset-4 hover:text-white">
            privacy policy
          </Link>
          .
        </p>
      )}
    </div>
  );
}

function SignInInstead({ next, onSwitch, children }: { next: string; onSwitch?: () => void; children: ReactNode }) {
  const cls = "text-white underline underline-offset-4";
  return onSwitch ? (
    <button type="button" onClick={onSwitch} className={cls}>
      {children}
    </button>
  ) : (
    <Link href={`/login?next=${encodeURIComponent(next)}`} className={cls}>
      {children}
    </Link>
  );
}

/** Straight under "Create an account", which is what everyone signed out sees first. */
export function SignInLine({ next, onSwitch }: { next: string; onSwitch?: () => void }) {
  return (
    <p className="mt-3 text-ash">
      <SignInInstead next={next} onSwitch={onSwitch}>
        Sign in
      </SignInInstead>{" "}
      if you already have an account
    </p>
  );
}

/** Sends the confirmation email again, for one that never arrived. */
function ResendLink({ email, redirectTo }: { email: string; redirectTo: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  async function resend() {
    setState("sending");
    try {
      const result = await browserSupabase()?.auth.resend({ type: "signup", email, options: { emailRedirectTo: redirectTo } });
      setState(result && !result.error ? "sent" : "failed");
    } catch {
      setState("failed");
    }
  }
  return (
    <p className="mt-4 text-sm text-ash" role="status">
      {state === "sent" ? (
        `Sent again to ${email}.`
      ) : (
        <>
          <button
            type="button"
            onClick={resend}
            disabled={state === "sending"}
            className="text-white underline underline-offset-4 disabled:opacity-50"
          >
            {state === "sending" ? "Sending…" : "Send the email again"}
          </button>
          {state === "failed" && " That didn't send. Wait a minute and try again, or continue with Google."}
        </>
      )}
    </p>
  );
}

// Apple's logo, in the button's text colour as Apple's sign-in guidelines allow.
function AppleMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  );
}

// Google's "G" mark, kept in its brand colours as Google's sign-in guidelines require.
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
