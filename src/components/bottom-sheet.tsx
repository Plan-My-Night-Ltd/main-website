"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

// A small sheet that slides up from the bottom (spec 13.4): the grey grab bar at the
// top shows it can be swiped down to close, the X stays top right, and tapping outside
// or Escape closes it too. The page behind doesn't scroll or pull to refresh. Used by
// Modify booking and "Did you book it?"; the venue pop-up and the chat have their own.

const closeDragPx = 100;

export function BottomSheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(0);
  const dragFrom = useRef<number | null>(null);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const { overflow, overscrollBehavior } = document.body.style;
    const html = document.documentElement.style.overscrollBehavior;
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
    document.documentElement.style.overscrollBehavior = "none";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      document.body.style.overscrollBehavior = overscrollBehavior;
      document.documentElement.style.overscrollBehavior = html;
    };
  }, [onClose]);

  function onPointerDown(e: PointerEvent<HTMLElement>) {
    dragFrom.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: PointerEvent<HTMLElement>) {
    if (dragFrom.current !== null) setDrag(Math.max(0, e.clientY - dragFrom.current));
  }
  function onPointerUp() {
    if (dragFrom.current === null) return;
    dragFrom.current = null;
    if (drag > closeDragPx) onClose();
    setDrag(0);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="presentation">
      <div className="absolute inset-0 bg-black/70 motion-safe:animate-[pmn-fade-in_200ms_ease-out]" onClick={onClose} aria-hidden />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        style={{ transform: drag ? `translateY(${drag}px)` : undefined }}
        className={`relative flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl border-t border-line bg-raised focus:outline-none motion-safe:animate-[sheet-up_260ms_cubic-bezier(.2,.8,.2,1)] sm:max-w-lg sm:rounded-3xl sm:border sm:motion-safe:animate-[drop-in_200ms_ease-out] ${
          drag ? "" : "transition-transform duration-200"
        }`}
      >
        <div
          className="flex shrink-0 cursor-grab touch-none justify-center pt-3 pb-2 active:cursor-grabbing"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <span className="h-1 w-10 rounded-full bg-white/25" />
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute top-3 right-3 flex size-10 items-center justify-center rounded-full text-ash hover:text-white"
        >
          <svg aria-hidden viewBox="0 0 12 12" className="size-3.5">
            <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </button>
        <div className="overflow-y-auto overscroll-contain px-6 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-8 sm:pb-8">
          {children}
        </div>
      </div>
    </div>
  );
}
