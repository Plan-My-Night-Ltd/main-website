import { CocktailGlass } from "@/components/plan-loader";

// Shown while a plan is put together when someone opens a plan link directly or
// refreshes (for a signed-in guest, Claude may still be choosing the venues). After
// "Plan my night" the full loading screen in the /plan layout covers this.
export default function Loading() {
  return (
    <div className="flex min-h-[70dvh] flex-col items-center justify-center px-6" role="status">
      <p className="text-xs tracking-[0.3em] text-ash">PLANNING YOUR NIGHT</p>
      <CocktailGlass fill={0.55} className="mt-10 w-28 sm:w-32" />
      <span className="sr-only">Planning your night…</span>
    </div>
  );
}
