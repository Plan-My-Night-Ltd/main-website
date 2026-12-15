"use client";

import { useActionState, useState } from "react";
import { deleteAccount } from "@/app/account/actions";
import { button } from "@/components/ui";

// The foot of the account page: delete the account and everything in it (UK GDPR).
// Two steps, so it can't happen by accident. The second says what goes.
export function DeleteAccount() {
  const [asked, setAsked] = useState(false);
  const [state, action, pending] = useActionState(deleteAccount, null);

  if (!asked) {
    return (
      <button type="button" onClick={() => setAsked(true)} className="text-sm text-ash underline underline-offset-4 hover:text-white">
        Delete your account
      </button>
    );
  }

  return (
    <form
      action={action}
      // This browser's leftovers (the My nights dot, the last plan opened, chat history) go too.
      onSubmit={() => {
        try {
          localStorage.clear();
          sessionStorage.clear();
        } catch {}
      }}
      className="max-w-xl rounded-2xl border border-line p-6 sm:p-8"
      aria-labelledby="delete-account"
    >
      <h2 id="delete-account" className="text-xl font-light">
        Delete your account?
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-ash">
        This deletes your account straight away, with your saved nights, the places you&apos;ve been, your favourites and
        any booking requests. It can&apos;t be undone. Plans you&apos;ve shared will still open for friends who have the
        link, but they won&apos;t be linked to you.
      </p>
      {state?.error && (
        <p className="mt-4 text-sm text-danger" role="alert">
          {state.error}
        </p>
      )}
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="submit" disabled={pending} className={`${button.ghost} border-danger/60 text-danger hover:border-danger`}>
          {pending ? "Deleting…" : "Delete my account"}
        </button>
        <button type="button" onClick={() => setAsked(false)} disabled={pending} className={button.light}>
          Keep my account
        </button>
      </div>
    </form>
  );
}
