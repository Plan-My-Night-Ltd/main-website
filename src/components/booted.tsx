"use client";

import { useEffect } from "react";

// Whether the app had already started before this render: false only while the page a
// browser loaded from scratch (a refresh, the redirect back from sign-in) first renders.
// <Booted /> sits last in the root layout, so its effect runs after every page's own.
// plan/[id]/loading.tsx uses it: no glass after a refresh or sign-in (spec 12.2).

let booted = false;

export function hasBooted(): boolean {
  return booted;
}

export function Booted() {
  useEffect(() => {
    booted = true;
  }, []);
  return null;
}
