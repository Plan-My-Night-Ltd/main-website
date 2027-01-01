# Plan My Nights website

@AGENTS.md

A Next.js 16 (App Router), React 19, TypeScript and Tailwind 4 site on Vercel, with Supabase for the database and sign-in, and Claude for picking venues and the plan chat. This repository is public: no keys, private links or personal data in any file.

## Commands

```bash
npm ci                                      # install
npm run dev                                 # local site on http://localhost:3000
npm run lint                                # must have 0 errors
npx next typegen && npx tsc --noEmit        # type check; typegen must run first
npm run build                               # production build
npm run eval:plans                          # recommendation test (reads the live venue data, no AI calls)
npm run eval:plans -- --case qa1-t6         # one case only
```

There are no unit tests. Lint, the type check and the build are the checks for every change.

Without Supabase keys, `npm run dev` shows sample venues with sign-in switched off, which is enough for most design and copy work. `eval:plans` needs `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. If a task needs any other key, say so and stop.

These scripts cost money or write to the live database. Never run them without being asked: `import:venues`, `tag:venues`, `score:venues`, `enrich:booking`, `fetch:instagram`, `find:instagram -- --apply`, `find:bookings -- save`, `check:closed -- --apply`.

## Where things are

| Area | Files |
| --- | --- |
| The form | `src/components/questionnaire.tsx`, `src/lib/plan/answers.ts` (every option and rule) |
| Plan page | `src/app/plan/[id]/page.tsx`, `src/components/plan-itinerary.tsx`, `src/components/stop-card.tsx` |
| Venue pop-up | `src/components/venue-sheet.tsx` |
| "Did you book?" and other booking pop-ups | `src/components/booking-sheets.tsx` |
| Choosing venues | `src/lib/plan/build.ts`, `src/lib/venues.ts`, `src/lib/ai/curate.ts` |
| Plan chat | `src/components/plan-chat.tsx`, `src/lib/ai/chat.ts` |
| AI models and daily limits | `src/lib/ai/config.ts` |
| Booking links | `src/lib/booking/`; the links are in the database (`venues.booking_url`) and the monthly search for missing ones is `scripts/find-bookings.mts` |
| Sign-up and sign-in | `src/components/auth-form.tsx`, `src/app/auth/callback/route.ts` |
| Colours, type sizes, phone nav height | `src/app/globals.css` |
| Button styles | `src/components/ui.ts` |
| Areas on the site and their order | `src/lib/data/areas.ts` (`shownAreaSlugs`) |
| Logo | `src/components/logo.tsx` (header, footer, plan link preview); `src/components/logo-globe.webp` (All set); `src/app/icon.svg`, `favicon.ico` and `apple-icon.png` (browser tab, phone home screen) |
| Admin area | `src/app/control-center/` |
| Database | `supabase/migrations/` (add a new file; never edit an old one) |
| Venue import, every 29 days | `.github/workflows/venue-import.yml`; Foursquare's data can't be kept longer than 30 days without a refresh |

## Rules

- Never push to `main`: it deploys to the live site. Use a branch and a pull request.
- Design for 390px wide first. Anything fixed to the bottom of the screen must sit above `--bottom-nav`. Pop-ups use `bottom-sheet.tsx`.
- Reuse the colours in `globals.css` and the buttons in `ui.ts`. Gold means "done" only, always with a tick and words.
- Two fonts. Marcellus (`font-display`, and automatic at `text-display` and `text-title`) for headings and the names of venues and areas. Jost for everything else.
- UK spelling, and London time for every date and time.
- AI calls run on the server, for signed-in people only, and stay within the daily limits.
- If Claude fails or times out, the page must still show a plan.
- The admin email is set in both `src/lib/admin.ts` and the database. Changing one means changing both.
