"use client";

import { useSyncExternalStore } from "react";

// The dot on the My nights tab (spec 12.7): shown when a plan is saved for the first
// time, cleared once My nights is opened. Kept in this browser only.

const storageKey = "pmn-new-night";
const changeEvent = "pmn-new-night";

export function flagNewNight(): void {
  try {
    localStorage.setItem(storageKey, "1");
  } catch {}
  window.dispatchEvent(new Event(changeEvent));
}

export function clearNewNight(): void {
  try {
    if (localStorage.getItem(storageKey) === null) return;
    localStorage.removeItem(storageKey);
  } catch {}
  window.dispatchEvent(new Event(changeEvent));
}

function subscribe(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", onChange); // other tabs
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function read(): boolean {
  try {
    return localStorage.getItem(storageKey) === "1";
  } catch {
    return false;
  }
}

export function useNewNight(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
