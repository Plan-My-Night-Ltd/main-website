# Recommendation scoreboard

One row per `npm run eval:plans -- --record`. Record a run after every change to the engine, the tags or the venue data, and say what changed.

| Date | Cases | Checks passed | What changed |
| --- | --- | --- | --- |
| 2026-12-15 | 8 | 79/131 (60%) | Baseline: QA round 1 (founder tests 1–8), before any fixes. Founder average 4/10. |
| 2026-12-15 | 8 | 105/130 (81%) | Round 1 engine fixes: cuisine a must on the main cuisine, every stop in the area (1.3 km) with shorter legs, rooftop at the drinks stop only (and Roof Deck found), exact budget level first, spec 7.3 timings, cab legs shown as cab, no fast food for dinner, ranking by distance to the area centre, musts in Claude's prompt (curation key v3). Remaining failures are data: music tags, wrong vibe tags, missing venues. |
