// Shown while a plan is put together (for a signed-in guest, Claude may still be
// choosing the venues for a few seconds).
export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-4 pt-24 pb-24 sm:px-8" role="status">
      <p className="text-xs tracking-[0.3em] text-ash">PLANNING YOUR NIGHT</p>
      <div className="mt-6 h-12 w-64 animate-pulse rounded bg-white/10" />
      <div className="mt-16 max-w-3xl space-y-10">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-6">
            <div className="h-5 w-16 animate-pulse rounded bg-white/10" />
            <div className="flex-1 space-y-3">
              <div className="h-4 w-24 animate-pulse rounded bg-white/10" />
              <div className="h-8 w-72 max-w-full animate-pulse rounded bg-white/10" />
              <div className="h-4 w-full max-w-md animate-pulse rounded bg-white/5" />
            </div>
          </div>
        ))}
      </div>
      <span className="sr-only">Planning your night…</span>
    </div>
  );
}
