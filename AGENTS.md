<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Recommendations

Before changing how venues are recommended (`src/lib/plan/`, `src/lib/ai/curate.ts`, `src/lib/venues.ts`, the `plan_candidates` SQL, or `scripts/import-venues.mts` / `scripts/tag-venues.mts`), read `docs/recommendations/LEARNINGS.md`. After the change, run `npm run eval:plans -- --record`, say what changed in `docs/recommendations/scoreboard.md`, and update the learning it addresses. New test findings go into `docs/recommendations/cases.json` and `LEARNINGS.md`.
