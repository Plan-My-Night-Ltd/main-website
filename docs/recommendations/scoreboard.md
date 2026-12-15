# Recommendation scoreboard

One row per `npm run eval:plans -- --record`. Record a run after every change to the engine, the tags or the venue data, and say what changed.

| Date | Cases | Checks passed | What changed |
| --- | --- | --- | --- |
| 2026-12-15 | 8 | 79/131 (60%) | Baseline: QA round 1 (founder tests 1–8), before any fixes. Founder average 4/10. |
| 2026-12-15 | 8 | 105/130 (81%) | Round 1 engine fixes: cuisine a must on the main cuisine, every stop in the area (1.3 km) with shorter legs, rooftop at the drinks stop only (and Roof Deck found), exact budget level first, spec 7.3 timings, cab legs shown as cab, no fast food for dinner, ranking by distance to the area centre, musts in Claude's prompt (curation key v3). Remaining failures are data: music tags, wrong vibe tags, missing venues. |
| 2026-12-15 | 8 | 103/125 (82%) | Tagging trial: 63 venues (the founder's and the tests' picks) re-tagged by Claude with the spec 7.5 fields, and Claude's tags now replace the keyword tags. Music now passes (Zoo Bar R&B, Maddox house) and Bar Remo, Fabric and Phonox lose their wrong tags. Fewer checks (125) because Test 8 now finds no club: Phonox is house, not chart, and Claude prices it ££. Test 7 dinner moves to Bagatelle and Test 4 to The Cambridge: untagged venues still carry the crude keyword tags and outscore tagged ones, so this mixed state needs every venue tagged. Tags match the founder's notes 28 of 32. |
| 2026-12-15 | 12 | 143/172 (83%) | Spec 7.2 grid (L-013): drinks and late stops follow energy plus budget (late DJ bar for Dancing £, club for ££££ with 4+, hotel or rooftop bar for Chilled £££, a pub for Pub), Claude's judgement fields in the score (solo, celebration, energy, chain, group size, walk-in), and Claude told each stop's kind (key v4). New check "right kind of venue (7.2)": 13/15. Four new grid cases, all pass. The founder's 8 cases: 115/142 (81%), with the new check; Test 8's misses are data (Brixton). |
