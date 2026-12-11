"use client";

import type { ReactNode } from "react";
import { useUser } from "@/lib/supabase/use-user";

// Shows its children only to guests who aren't signed in, e.g. the site footer, which
// is for browsing before an account. It's in the page as sent (so search engines and
// signed-out guests get it straight away) and steps aside once a signed-in user is found.
export function SignedOutOnly({ children }: { children: ReactNode }) {
  return useUser() ? null : children;
}
