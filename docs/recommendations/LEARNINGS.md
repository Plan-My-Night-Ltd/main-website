# How PlanMyNights recommends venues: what we've learnt

This file is the memory of the recommendation engine. Every round of testing adds to it, and every change to the engine, the venue tags or Claude's prompts should start here. The aim is simple: **the night we plan must match what the guest answered in the form.**

Last updated: 31 Dec 2026, music, Hidden gem and Aesthetic as musts (L-020). Before that, 30 Dec, after the founder's chat test (L-019). Before that, 29 Dec, with the owner's adjustments D-50 to D-59 (L-008, L-016, L-017, L-018). Before that, 26 Dec, after the founder's live-site test of 22 Dec (L-014). Before that, 15 Dec, after QA round 1 (founder's tests 1–8, run 13 Dec) and the first round of engine fixes. Founder's average score: **4/10** (before the fixes). Regression checks passing: **60% before, 81% after the engine fixes**, see [scoreboard.md](scoreboard.md). What's left is mostly data (L-004, L-005, L-009).

## The loop

1. **Test.** Someone plans real nights and scores them (the founder's sheet: brief, itinerary, score, what's wrong, a better venue).
2. **Capture.** Each brief goes into [cases.json](cases.json) with the venues to avoid and the better ones suggested. Cases are never deleted. A case that no longer applies is marked `retired`, with the reason.
3. **Reproduce.** `npm run eval:plans` replays every case through the real engine on the live venue data. A new failure should show up there before anyone fixes it.
4. **Learn.** Add or extend a learning below: the evidence, the root cause in code or data, and the rule we now follow.
5. **Fix and prove it.** Change the engine, the prompt or the data. Run `npm run eval:plans -- --record` and say what changed in the scoreboard. A fix that lowers the overall score is reverted or explained.
6. **Correct the data.** Venue facts learnt in testing go into the corrections table, then into the database as hand-set values.

Rules for editing this file: keep each learning short, write the rule as an instruction, and name the file it's enforced in. When a learning is fixed, keep it and set its status to Fixed, with the date and the scoreboard result.

## How a plan is made today

| Step | Where | What it does |
| --- | --- | --- |
| Venue data | `scripts/import-venues.mts` (every 29 days) | Imports the top-rated restaurants, bars and clubs per area from Foursquare. Tags each venue with **keyword rules** on Foursquare's categories and "tastes" (`auto_vibe_tags`, `auto_music_tags`). Labels its area as the **nearest area centre**. |
| AI tags | `scripts/tag-venues.mts` | Claude reads each venue and adds `ai_tags`, `ai_music_tags`, `ai_setting` (rooftop, basement…), `ai_price_band` and `ai_summary`. **Only 20 of 2,860 venues have been through it.** |
| Shortlist | `plan_candidates()` SQL (migration `20261205000000_ai_price.sql`), `planCandidates()` in `src/lib/venues.ts` | Up to 100 venues per stop (300 for a dinner with a cuisine). Hard filters: venue type, open that weekday, price band (the guest's level or one below), within 1.8 km of the area plus one hop. Cuisine, vibe and music only add points here; the engine applies the musts next. |
| Ranking | `rankForStop()` and `score()` in `src/lib/plan/build.ts` | Musts, in order: in the area (1.3 km of the centre) with each leg in reach (0.8 km walking, 2 km Tube, 3 km cab), open long enough, **cuisine on the main cuisine**, no fast food for dinner, **rooftop only at its one stop**, the exact budget level when any fits. If nothing fits, it looks out to 1.8 km (not when walking) and says so in a note. Then one additive score: tags +3/+2, music +8 (a club without it −6), price, rating, distance from the area centre and the last stop, booking signals. |
| Claude | `src/lib/ai/curate.ts` (signed-in guests) | Picks each stop from a shortlist: the top 8 plus 6 at random from the next 40. Its prompt starts with the musts (cuisine, area, music promises, occasion), then who's coming, energy, vibes, budget and group size. Stored picks are keyed `v3`. |
| Chat | `src/lib/ai/chat.ts` | Reshapes the night after it's planned: adds, drops, reorders, retimes and swaps stops. `find_venues` keeps to the form's brief; `search_nearby` looks only at opening hours and distance (L-019). |
| Checks | `buildPlan()` | Claude's pick is used only if it's in the ranked list for that stop; otherwise the top-scored venue is used. |

## What each answer must guarantee

This is the contract the engine owes the guest. **Must** = never broken (when nothing fits, say so honestly; never quietly break it). **Should** = ranks higher. "Today" is how the engine behaves now.

| Answer | Must | Should | Today |
| --- | --- | --- | --- |
| Area | Every stop in the chosen neighbourhood. For Anywhere central, one cluster of stops. | Same street or Tube between stops. | Every stop within 1.3 km of the centre, nearer ranking higher; a note when it has to look wider. Area *labels* still come from the nearest area centre (Mayfair venues show as Carnaby). ✓ engine, ✗ labels |
| Getting around | Each leg ≤ 10 min walking, ≤ 15 min by Tube or cab. The time is shown for the mode chosen. | | Hops up to 0.8/2/3 km. Cab legs show as cab (walk only next door). ~ |
| Who's coming | Date: somewhere you can talk, not loud. Just me: bar seating, not a group-booking bar. Celebration: a sense of occasion, takes bookings. Work: bookable for groups. | Matching tags. | Tags only add points, and the tags are unreliable (L-004). ✗ |
| Party size | 6 or more: takes bookings and has room. | | Booking data only nudges the score. Booking links known for 794 venues (1 Jan 2027). ✗ |
| Kind of night | The stops asked for, in order. | | ✓ |
| Budget | Price band = the level chosen (one below only when nothing at the level fits). | | ✓ The exact level when any fits. 469 venues have no price at all. |
| Energy | Chilled = conversation level. Pub = a proper pub. Dancing = a DJ or dance floor at the late stop. | | Tags only. ~ |
| Vibe: Rooftop | A rooftop at the stop where it makes sense (drinks, if the night has drinks). | | ✓ The drinks stop, or dinner on a dinner-only night, after cuisine. |
| Vibe: Hidden gem | A hidden gem at one stop (drinks, else dinner), or a note when none fits. Never a chain or a famous name. | Hidden gems at the other stops. | ✓ (L-020), as far as the scores are right. |
| Vibe: Live music | Live music **on that night**. | | A must at one stop, for venues known for it (L-014). Which nights isn't known. ~ |
| Vibe: LGBTQ+ | An LGBTQ+ venue at the drinks and dancing stops, or a note when none fits. Never suggested when it wasn't asked for. | | ✓ (L-016) |
| Vibe: Aesthetic | A design-led room at one stop (drinks, else dinner), or a note when none fits. | Design-led rooms at the other stops. | ✓ (L-020), as far as the scores are right. |
| Cuisine | The dinner's **main** cuisine is one asked for. If none is nearby, widen the area or say so. Never claim a cuisine the venue doesn't serve. | | ✓ A must on the main cuisine; a note when none fits. Limited by data: missing venues and 190 restaurants with no specific cuisine. |
| Music | The club plays that music **that night**. | Alternatives for the late stop. | A must for venues known for it, or a note when none fits (L-020). Which nights isn't known (L-005). ~ |
| Date and time | Open on arrival for the whole stop. Stop lengths per spec 7.3. | | ✓ |
| Energy + budget (spec 7.2) | Dancing band 1 → a late DJ bar, not a club; band 3–4 with 4+ → a club. Chilled band 3 → a hotel or rooftop cocktail bar. Pub band 1 → a proper pub. | | The late stop is always a club. ✗ (L-013) |

## Learnings

### L-001 Cuisine is a must, and nothing may override it
- **Evidence:** 4 of 6 dinners had the wrong cuisine: Greek for Japanese (T2), Greek for French (T7), pizza for Indian (T6), Japanese for Latin American (T8). In T2 and T7 Elysée was the only dinner offered. Claude's own picks on 13 Dec included Scott's (seafood) for a steak brief and Bao Noodle Shop (Taiwanese) for Indian.
- **Root causes:**
  1. Cuisine only adds points (`score()` in `build.ts`: +6 or −3; `plan_candidates()`: +6). A well-rated pizzeria near the centre beats a distant Indian.
  2. The Rooftop rule runs first. "When any rooftop fits, only rooftops are offered" (`rankForStop()`), and Elysée (Greek, with a roof deck) is the only rooftop restaurant nearby. Cuisine never gets a say, and there are no alternatives.
  3. Matching uses **any** Foursquare category, not the main one, so a "Bar and Grill" counts as steak.
  4. Claude's prompt (`curateSystem` in `curate.ts`) has no cuisine rule at all.
  5. The patterns in `cuisineOptions` (`answers.ts`) miss cuisines: Latin American doesn't include arepa, Venezuelan, Colombian or Cuban.
  6. The 100-venue SQL pool covers the whole hop radius, so few cuisine matches are near the area. In T6 the dinner shortlist was 7% Indian.
- **Rule:** Cuisine is a hard filter on the restaurant's main cuisine (hand-set `cuisine`, else its first category). Apply it before vibes. If nothing matches in the area, widen the search one step and say so in a note. Never fall back to another cuisine silently. Claude's prompt must say the dinner must serve a cuisine asked for.
- **Fix:** Engine (filter in `plan_candidates()` and `rankForStop()`), prompt (`curate.ts`), patterns (`answers.ts`), data (a main-cuisine column filled by AI tagging, L-004).
- **Checks:** `cuisine (main)`, `shortlist mostly right cuisine`.
- **Status:** Engine fixed 15 Dec (cuisine 2/6 → 6/6, shortlist 1/6 → 6/6): a must on the main cuisine before rooftop, a wider dinner pool, fuller patterns (arepa, okonomiyaki, Nepalese…), no fast food, Claude's prompt. When nothing fits the plan says so. Still open: the data (missing restaurants, a main-cuisine field from tagging).

### L-002 "Area" means the neighbourhood the guest chose
- **Evidence:** T7 Marylebone: dinner in Fitzrovia, drinks at the Shard. T3 Mayfair: club in Clerkenwell. "Or try" options in other areas (T1, T6, T7). Mayfair addresses labelled Carnaby (Bar Remo, The Windmill, Maddox Club).
- **Root causes:** `inChosenArea()` accepts anything within 1.8 km of the centre. Later stops only need to be within a hop of the last stop: 5 km by cab, which is how T7 reached London Bridge. Area labels come from the nearest area centre (`nearest(areas…)` in `import-venues.mts`), so anything near Regent Street becomes "Carnaby".
- **Rule:** Every stop is in the chosen neighbourhood (proposed: within 1.2 km of its centre, `nearKm` in the eval). For Anywhere central, keep all stops in one cluster. Each leg is at most 10 min walking or 15 min by Tube or cab. Take the area label from the postcode or address, not the nearest centre.
- **Fix:** Engine (`build.ts`, `plan_candidates()`), data (relabel areas).
- **Checks:** `in the area`, `leg time`, `shortlist mostly in area`.
- **Status:** Engine fixed 15 Dec (in the area 12/16 → 16/16): every stop within 1.3 km of the centre, legs 0.8/2/3 km, ranking by distance to the centre, a wider look only when nothing fits and never when walking. Still open: area labels from postcodes, and per-area boundaries instead of one radius.
- **Learnt while fixing:** widening for a cuisine can drag the whole night away (Test 8 went to a Clapham Taco Bell, then a 19-minute walk). Walking nights stay put and say so; fast food never counts as dinner.

### L-003 The best match must be the top pick
- **Evidence:** Ain't Nothin' But (live blues nightly) behind Cahoots (T5). Maddox Club behind Fabric (T3). Connaught Bar behind The Coburg Bar (T3).
- **Root cause:** One additive score, where rating, being checked, booking signals and price can outweigh an answer that wasn't met. Fabric beats Maddox because Fabric has a house-music tag and Maddox has no music tags (a data gap), and a cab hop out of the area barely costs points.
- **Rule:** Rank in tiers. First the musts (L-001, L-002, budget, open). Then the number of the guest's answers the venue meets (area, cuisine, energy, each vibe, music, occasion, group size). Only then quality (rating, checked, popularity) and tie-breakers.
- **Fix:** Engine (`score()` and the SQL order).
- **Checks:** `not a rejected pick`, `founder's pick offered`.
- **Status:** Partly fixed 15 Dec: musts now filter instead of scoring (L-001, L-002, L-007, L-010), and music counts double. Maddox Club and Connaught Bar now lead Test 3. A full tiered score is still to do once the tags can be trusted (L-004). The spec 7.2 kind of venue is now a must too (L-013), and the judgement fields score as in L-004.

### L-004 Vibe and occasion tags must be backed by evidence
- **Evidence:** Chain pubs as hidden gems (T6). Loud Bar Remo tagged romantic for a chilled date (T1). Group-focused Cahoots for someone on their own (T5). Warehouse club Fabric as glamorous (T3). A pub tagged glamorous (T4).
- **Root causes:**
  1. Keyword rules on Foursquare's tastes (`vibeRules` in `import-venues.mts`) are crude. "Casual" makes a venue "relaxed" (Fabric), and "lounge" or "upscale" makes it "glamorous". Across the database: **619 venues are tagged glamorous (97 of 631 pubs)**, and **527 are tagged both relaxed and buzzy**.
  2. Claude's tagging, which judges each venue properly, **has run on 20 of 2,860 venues**.
  3. Tags only add up. A venue's tags are hand tags, keyword tags and AI tags combined (`toVenue()` in `venues.ts`), so a wrong keyword tag survives even after Claude or a person tags the venue properly. There's no way to say "not glamorous".
  4. The vocabulary can't say what the founder checks: chain, solo-friendly, celebration-friendly, conversation-level noise, group capacity, main cuisine.
- **Rule:** A venue gets a vibe or occasion tag only with evidence (reviews, listings, or Claude's confident knowledge). Claude's tags replace the keyword tags once a venue is AI-tagged, and hand tags replace both. Chains are never hidden gems. Use `solo-friendly` for Just me and `celebration` for celebrations.
- **Fix:** Data and engine. Extend `tag-venues.mts` (add chain, solo-friendly, celebration, noise level, group size, main cuisine; make tags replace rather than add), then **run it on every venue** (cost: run 50 first; the script prints the cost per 1,000). Add a way to block a tag by hand. Spec 7.5 lists the fields each answer relies on: `celebration_friendly`, `solo_friendly`, `energy`, `price_tier`, `cuisine`, `music_primary` and `music_secondary`, `late_licence_until`.
- **Checks:** `vibe asked for`, plus the founder's avoid lists.
- **Status:** In progress (15 Dec).
  - Done: `tag-venues.mts` now asks for main cuisine, chain, solo, celebration, energy, largest group and bookings, with stricter tag rules taken from the founder's notes (buzzy and relaxed never both, a loud room is never romantic, glamorous isn't for pubs or warehouse clubs, live music means most nights). Once a venue is AI-tagged its tags replace the keyword tags (`toVenue()` and, after `20261215000100_ai_venue_details.sql`, `plan_candidates`), and a hand tag written `-glamorous` blocks that tag.
  - Trial on 63 venues (batch `msgbatch_018w7kFrHhBprDi8BrVr713a`, answers in `scripts/.tag-results/`): **$0.45, about $7 per 1,000 venues, so about $20 for all 2,860.** Matches the founder's notes on **28 of 32** checks. Misses: The Coburg Bar marked bookable (Foursquare says it takes reservations), The Williams Ale & Cider House not marked a chain, The Porterhouse still live music, The Social still R&B. These need hand corrections; tagging alone won't fix them.
  - Engine now uses the new fields (15 Dec, `judgementScore()` in `build.ts`): solo-friendly for Just me (+3, or −4 when not), celebration (+3), the venue's energy against Chilled or Buzzy (+2, or −3 for Chilled and −2 for Buzzy when it doesn't match), a party bigger than the venue takes (−4), walk-in only for 6+ (−3), and a chain asked to be a hidden gem (−6; chains also lose the "hidden" tag). Claude's main cuisine counts as the main cuisine unless a person set one. Claude's prompt line carries chain, energy, solo, celebration and group size.
  - Next: tag every venue (a partly tagged database is unfair: untagged venues keep the crude keyword tags and outscore tagged ones, as in Test 4), then let the engine use the new fields: energy for the chilled or buzzy ask (Test 7 picked a buzzy, house-music Bagatelle for a chilled date), solo for Just me, celebration for Celebration, chain to rule out hidden gems, largest group and bookings for big parties.

### L-005 Never promise music we can't confirm for that night
- **Evidence:** Phonox (house and techno) for chart and party, and the only club offered (T8). Live music promised at Cahoots on a Tuesday, when there is none (T5). R&B at The Social unconfirmed (T2).
- **Root causes:** Only **21 of 120 clubs** have any music tag, 14 of them "live-jazz". Tags don't depend on the night. "Live music" comes from keywords like "music" in Foursquare's tastes. Brixton has one club in our data, so there was no alternative.
- **Rule:** Tag each club's music by day of the week, from listings. Promise live music only when it's listed for that night; otherwise make no music promise. Always offer alternatives for the late stop; if there are none in the area, look one hop wider.
- **Fix:** Data (a music-by-night source; see Decisions), prompt (no unconfirmed promises), engine (alternatives for the late stop).
- **Checks:** `music`, `vibe asked for` (live music).
- **Status:** Open. Needs a data source.

### L-006 Stop timings
- **Evidence:** Dinner is 2 hrs for 2, 6 and 8 people. Only 1 hr of drinks before dancing (T2, T3). The founder asks for spec 7.3: dinner 1.5 hrs for 2, 2 hrs for 3–5, 2.5 hrs for 6+; 1.5–2 hrs of drinks before dancing.
- **Root causes:** On 11 Dec we chose whole hours, with dinner always 2 hrs (`stopEnd()` in `build.ts`). Drinks before dancing are 2 hrs unless the bar shuts sooner. Pubs closing at 11pm (The Windmill) give 1 hr, because the drinks stop only needs to be open 1 hr after arrival.
- **Rule (spec 7.3, confirmed 15 Dec, replacing the whole-hour rule of 11 Dec):** dinner 1.5 hrs for 2, 2 hrs for 3–5, 2.5 hrs for 6+. Drinks before dancing 1.5–2 hrs, ending so the group reaches the late stop around 11pm, at a bar open at least 1.5 hrs after arrival. Drinks as the last stop "until late". The late stop until it closes. Travel on top; dinner starts at the chosen time.
- **Checks:** `drinks before dancing`.
- **Status:** Fixed 15 Dec (`dinnerMinutes()` and `stopEnd()` in `build.ts`). Still open: use `late_licence_until` (spec 5) once we hold it.

### L-007 Budget means the level chosen
- **Evidence:** Elysée (£30–60 a head) for a £100–175 date night (T7). Budget fitted at 15 of 16 venues otherwise.
- **Root cause:** `withinBudget()` and the SQL always allow one level below.
- **Rule:** The exact level when any venue at it fits; one below only when none does.
- **Status:** Fixed 15 Dec. Open question: Foursquare's price tiers are per visit, ours are per night. For dinner and drinks under £50, only Foursquare's cheapest tier counts, which shuts out places like Dishoom (Test 6). Check the mapping in the next QA round.

### L-008 Booking labels and travel mode must be true
- **Evidence:** "Book a table" on The Coburg Bar, which takes no bookings (T3). Walking time shown although Cab was chosen (T3).
- **Root causes:** The Coburg Bar has a `booking_url` from enrichment, and any booking URL shows "Book a table". `estimateTravel()` treats any leg under 1.2 km as a walk, by design.
- **Rule:** Show "Walk-in only" when the venue takes no bookings, whatever links we hold. Show the mode the guest chose.
- **Status:** Travel fixed 15 Dec: on Cab, only a hop of 300 m or less shows as a walk. Booking label fixed 29 Dec (D-57): "Walk-in · no booking needed" shows only when we know the venue takes no bookings (`bookingsAt()` in `src/lib/booking/links.ts`). Venues that take bookings but have no link say "Book on their website" or "Call to book". When we don't know, the card says so and the guest can choose to walk in. Only a booking or a walk-in counts as sorted. The Coburg Bar is now a walk-in.

### L-009 The right venues must be in our data
- **Evidence:** 6 of the founder's 11 better venues aren't in our data: Bocca di Lupo, Aqua Kyoto, Gunpowder, Orrery, Arepa & Co (Brixton) and Dogstar.
- **Root cause:** The import takes the top-rated 100 restaurants and bars and 50 clubs from Foursquare in a 700 m box around each area centre. Well-known places just outside the box, or that Foursquare rates lower, are missed. There's no "must have" list.
- **Rule:** Keep a list of must-have venues (from testing and local knowledge), checked on every import. A venue a tester names as better is added within a week.
- **Fix:** Data. A must-have list imported by name, and more result pages for restaurants.
- **Check:** `founder's pick in our data`.
- **Status:** Open.

### L-010 Rooftop applies where it makes sense, and must find every rooftop
- **Evidence:** In T2 and T7 the Rooftop rule left one dinner option (L-001). The founder's better pick, The Nest (Treehouse Hotel, a "Roof Deck"), is in our data but was never offered.
- **Root causes:** Rooftop is forced on every non-club stop. The query that fetches all rooftops (`rooftopVenues()` in `venues.ts`) looks for the category "Rooftop Bar" but not "Roof Deck".
- **Rule:** Rooftop applies to the drinks stop when the night has one, and to dinner only when it's just dinner. It never overrides cuisine. The rooftop query includes every rooftop category.
- **Status:** Fixed 15 Dec (`rooftopStop()` in `build.ts`, "Roof Deck" in `rooftopVenues()`). The Nest is now offered in Test 7.

### L-011 Claude is only as good as its shortlist and its rules
- **Evidence:** Claude chose seafood for steak and Taiwanese for Indian (13 Dec curations).
- **Rule:** Claude only ever sees venues that already meet every must (L-001, L-002, L-007). Its prompt lists every must, so it never trades one away for variety. When the curation rules or shortlist change, bump `curationKey` in `curate.ts` so old stored picks aren't reused.
- **Status:** Fixed 15 Dec: the shortlist comes from the same must-filters, the prompt opens with the musts, and the key is `v3`. Not yet checked by the eval, which tests the engine without calling Claude; check in the next QA round.

### L-012 Save and Upgrade cards (removed 14 Dec)
- **Evidence:** Save cards suggested the wrong cuisine or area (T1, T5, T7). The Upgrade card offered a Fabric table for a glamorous celebration (T3); the T2 Upgrade card followed the rules.
- **Rule:** If the cards come back, they obey every must above.
- **Status:** Removed for launch.

### L-013 The late stop and the drinks stop follow energy plus budget (spec 7.2)
- **Evidence:** Spec 7.2 says the grid in spec section 3 "isn't being applied on the live site". Test 8 (Dancing, band 1) got Phonox, a club; the founder's better pick, Dogstar, is a late DJ bar, as the grid says.
- **Rule:** Dancing band 1 → a late DJ bar, not a club. Band 2 → a mix of late DJ bars and clubs. Bands 3–4 → a club (with a table for 4+ when the Upgrade card returns). Chilled band 3 → a hotel or rooftop cocktail bar. Pub band 1 → a proper pub, not a cocktail bar. Buzzy band 1 → a lively bar; bands 3–4 → a lively rooftop or premium bar with a DJ.
- **Fix:** Engine (the late stop may be a bar tagged dancing and open late; drinks-stop type from the grid), data (energy and late-licence fields, L-004).
- **Checks:** `right kind of venue (7.2)`, and the four `grid-*` cases in `cases.json`.
- **Status:** Engine done 15 Dec (`stopCell()` and `stopTypes()` in `build.ts`). Each drinks and late stop gets a cell from energy and budget (tier 1 = £, 2 = ££, 3 = £££ and ££££), with the venue types it may be and a test for "fits". When three or more venues fit, only those are offered; otherwise the ones that fit come first and the rest follow, so a swap is always on offer. A Dancing night with a club stop gets a buzzy bar for drinks. Claude is told the kind for each stop (curation key `v4`). The eval scores 13 of 15 stops right. The two misses are Test 8 in Brixton, where we hold no late DJ bar or lively bar within walking distance (L-009). Still open: "late" means open past 1am by our hours; `late_licence_until` would be better (spec 7.5).

### L-014 Live music, swaps and what we say must hold for the whole night
- **Evidence (22 Dec, Central London on foot, dinner then live music then R&B):** Blame Gloria, then Freud, picked for live music, and neither has any. The blurb put a Covent Garden bar in Soho. Swaps were in Marylebone and Fitzrovia, one of them ASK Italian. Reasons read "Your booked Italian dinner, kept as it is" and "though it was already suggested to you". Sway Bar's site is a 404.
- **Root causes:**
  1. On a Dancing night `wantedMusic()` looked for the dance music at the drinks stop too, so live music was worth only 3 points.
  2. With a whole part of town, dinner was picked on its own, then the rest had to fit around it (the engine's own pick was Victoria, with no live music or club in reach).
  3. Swaps were ranked against the stop before only, never the stop after or the pick itself.
  4. When the chat pinned a booked venue, its note about the pin was saved as the reason, and the shortlist's private marks were repeated to guests.
- **Rule:** Live music is a must at the drinks stop (dinner if there are no drinks), after rooftop; if nowhere fits, say so. Over a whole part of town, choose the first stop by the night around it. A swap is within reach of the stops either side. High-street chains come last unless the budget is £. Nothing Claude writes reaches a guest unchecked: `src/lib/plan/reasons.ts` drops notes to itself, wrong neighbourhoods and unbacked live-music claims.
- **Fix:** `liveMusicStop()`, `bestStart()` and `swapsFor()` in `build.ts`, `chains.ts`, `reasons.ts`, prompts in `curate.ts` (key `v5`) and `chat.ts`. Dead links: `npm run check:links` after each import rewrites `src/lib/data/dead-links.ts`; those links are hidden and the venue ranks lower, as it may have closed.
- **Checks:** `vibe asked for`, `swaps within a walk`, `swaps aren't chains`, cases `qa2-*`.
- **Status:** Fixed 26 Dec (79% → see scoreboard). Still open: whether there's live music on that night (L-005), and few live venues open late, so a Covent Garden night can still get O'Neill's.

### L-015 Scores against each answer, instead of yes/no tags (on trial)
- **Idea:** Claude scores every venue 0 to 3 on each answer in the form, with evidence and confidence, so a perfect date spot outranks a passable one. Venues with no Foursquare keywords (1,251) are read from their own home page.
- **How:** `npm run score:venues` (`scripts/score-venues.mts`, fields in `src/lib/plan/fit.ts`). Scores stay in `scripts/.venue-scores/` and, once `20261226000000_venue_fit.sql` is applied, the `venue_fit` table. The live tags and engine don't read them.
- **Bar:** the December trial's 32 founder checks, now written down in `tag-checks.json`. Opus 5.5's yes/no tags pass 28.
- **Trial (26 Dec, Sonnet 5.6, low effort, the same 63 venues):** 27 of 32, for $0.165. It misses the same four as Opus (The Social R&B, The Coburg Bar bookable, The Williams chain, The Porterhouse live music) plus Bar Remo, scored 2 for chilled.
- **Cost correction:** the December trial cost about $0.15, not $0.45. `tag-venues.mts` prices cached instructions at the full rate.
- **Against the keyword tags:** on the same 32 checks the keyword tags get 15 right, 9 wrong and can't answer 8. The checks come partly from complaints about those tags, so they're harder on them than a random sample.
- **Full run (26 Dec):** 2,858 of 2,860 venues for $7.33 in all; two had no valid answer. Confidence: 682 high, 1,328 medium, 848 low. 9 venues score 2 or more on both chilled and buzzy.
- **In the engine:** on by default since the founder chose to go live (26 Dec), before the blind test; `VENUE_SCORES=off` goes back to the tags. `fitPoints()` in `fit.ts` scores what was asked at each stop, `bestByFit()` in `venues.ts` replaces the SQL shortlist, and `fit-corrections.ts` holds what people found out, over the scores.
- **Learnt while connecting it:** a 1 ("would do") must cost points, or a venue wins on other answers; live music that was asked for comes before the 7.2 kind of bar (a Mayfair tea lounge beat Ain't Nothin' But). 17 venues in our data are members' clubs, guests' lounges and the like (`notForGuests`); the tags still offer them.
- **Eval:** 202/239 (85%) against 210/241 (87%) with the tags. Not a pass: the full-run step asked for no drop. Several checks read our own tags, so the blind test decides.
- **Status:** Waiting for the founder's blind test: `npm run compare:plans`, briefs in `cases.json` and `blind-briefs.json`. Of 20 briefs, 3 give the same night both ways and qa1-t5 was given away in conversation, so 16 count: switch over only if the scores win at least 12 (the agreed 70%) and no must is broken.

### L-016 LGBTQ+ venues are asked for, not assumed
- **Evidence:** D-58: LGBTQ+ venues came up for guests who hadn't asked, with nothing on the card to say so.
- **Rule:** Label them on the card. Suggest them only when LGBTQ+ is picked under Vibe, swaps included. When it's picked, it's a must at the bar and club stops.
- **How:** `lgbtqEvidence` in `venues.ts` (Foursquare's Gay Bar category and Claude's notes), `isLgbtq()` and `wantsLgbtq()` in `build.ts`, a rule in Claude's prompt (key `v7`).
- **Status:** Done 29 Dec. The eval checks every stop and swap. Limit: about 27 venues, mostly ££ and mostly in Soho, so other areas and budgets often get a note instead.

### L-017 Late starts and nights that are only about dancing
- **Rule:** Drinks and dancing is its own kind of night (D-53). From 11pm the bar is a 60-minute stop before the club; from midnight it's the club alone. No dinner is offered from 11pm. Times before 6am belong to the night before (`nightMinutes()`).
- **Rule:** Never plan a time that has passed or is under 30 minutes away in London (D-51): `src/lib/plan/past.ts`, checked in the form, on the server, in the chat and in Modify booking.
- **Status:** Done 29 Dec, cases `d53-club-11pm` and `d53-club-midnight`.

### L-018 Closed venues
- **Evidence:** Mister Nice (Mayfair) was still suggested after closing. Foursquare has no closing date for it, so the monthly import can't catch it.
- **Rule:** Check closures against Google Maps, not Foursquare: `npm run check:closed` (looks only; `--apply` unpublishes). Closures a person confirms go in `src/lib/data/closed-venues.ts`, which takes effect at once.
- **Status:** Built 29 Dec. First full check run 30 Dec, looking only: of 2,855 venues, 172 closed for good, 35 closed for now, 533 not found (`closed-check-2026-12-30.csv`). Nothing taken off yet. "Not found" isn't closed: Heaven and The Cadogan Arms are in it. A run is about 350 place lookups and 2,500 searches, inside Google's 5,000 free a month of each. Google allows 600 searches a minute, so the script paces itself and takes about 6 minutes. It then runs after each monthly import. Five are confirmed closed: Mister Nice, Botwa, Lio (listed twice) and Urban Golf. Clash Bar is shut for renovation until 2027 and still listed.

### L-019 The form is a starting point: the chat makes what they ask for happen
- **Evidence:** 30 Dec, Mayfair, ££££. The founder asked the chat for a pub between the bar and Maddox Club. It said it couldn't add a stop, that there was no pub nearby, and that The Clachan isn't one of our venues. All three were wrong: 15 pubs are within 300 m of Maddox, The Clachan among them.
- **Root causes:** A night could only hold one stop of each type. Every search kept to the form's budget, so £ pubs were hidden on a ££££ night. The chat denied a venue without looking it up.
- **Rule:** The form's area, budget, energy and vibe shape the first plan. A stop the guest adds follows what they said, plus opening hours and the walk. Never answer with what the plan can't do. Look a venue up before saying it isn't ours; one that isn't can still go in by name.
- **Rule:** Say only what we know. No claims about how busy a place is now, and no walking times a tool didn't give.
- **How:** A night is an ordered list of stops: the form's, plus up to four added (`extras`, `order` and `stays` in `answers.ts`, `rankExtra()` in `build.ts`). They stay out of `searchKey()`, so it's still the same saved night. `nearbyVenues()` in `venues.ts` ignores the brief. LGBTQ+ venues still only when asked (L-016), and nothing moves into the past (D-51).
- **Status:** Done 30 Dec, case `chat1-pub-before-club`. The chat itself was tried on six conversations (planning, ideas, during the night, late food, a place that isn't ours), not in the eval.

### L-020 Music, Hidden gem and Aesthetic are musts, and a miss is never quiet
- **Evidence:** 31 Dec, the founder asked what these answers do. They only moved the score, so a nearer or better-rated house club could beat an R&B one, and the plan said nothing when it missed. Rooftop, Live music and LGBTQ+ already had a must and a note.
- **Rule:** Music is a must at the club, or at the drinks on a dancing night without one. Hidden gem and Aesthetic are a must at one stop: drinks, else dinner. "Known for it" is a score of 2 or 3. When nowhere fits, say so on that stop. Never say it when somewhere did fit.
- **Rule:** An answer given by name comes first. Cuisine, LGBTQ+, Rooftop and Live music are applied before these, and on a Pub night a hidden cocktail bar doesn't count as the hidden gem.
- **How:** `musicStop()`, `roomStop()`, `must()` in `rankForStop()`, `musicNote()` and `roomNote()` in `build.ts`. With fewer than three matches, other venues fill up the swaps, marked `spare`: they're never picked for the guest and Claude never sees them. `bestByFit()` in `venues.ts` fetches every match in reach. A rule in Claude's prompt (key `v8`, only for nights that ask for one, so other stored picks stay).
- **Checks:** `music`, `vibe asked for`, `met, or says so`, cases `l20-*`.
- **Limits:** only as good as the scores, and 848 of 2,858 venues were scored with low confidence. Nothing here knows what's on that night (L-005).
- **Rule:** Earlier stops leave room for it. The best dinner or bar can be too far from the only club that plays their music, so `pickLookingAhead()` in `build.ts` takes the best one from which it can still be reached.
- **Tested on the live venues, 31 Dec:** 240 nights across 15 areas. What they asked for was met on 105 before and 157 after; quiet misses went from 135 to none (7 nights find no club at all). R&B and hip-hop is the weak one: only 14 clubs in London are known for it, 12 of them £££, so 35 of 60 nights say so.
- **Status:** Built 31 Dec. Nights that ask for none of the three are chosen as before, apart from L-021.

### L-021 A late night stored in two halves, and strip clubs listed as night clubs
- **Evidence:** 31 Dec, testing L-020 on the live venues. Electric Ballroom, Koko and Infernos looked shut at midnight, so Camden got SophistiCats (a strip club) and Clapham £££ got no club.
- **Root causes:** Foursquare stores some nights as 22:00 to 00:00, then 00:00 to 03:00 the next day, and we read only the first half. Foursquare also files some strip clubs under Night Club.
- **Rule:** Join the halves when a venue is loaded (`wholeNights()` in `venues.ts`), so plans and the hours we show are both right. Strip clubs go in `notForGuests` (`fit-corrections.ts`): never suggested in a plan. Check new imports for them.
- **Status:** Done 31 Dec, case `l21-chart-camden`. 5 of 60 ordinary nights changed, all to a club that's really open.

### L-022 Variety never beats a better match, and the summary matches the venues
- **Evidence:** 31 Dec, the 8 QA tests on the usual account and on a new one. The usual account got Wagamama ahead of SUSHISAMBA and Cahoots (no live music on a Tuesday) ahead of Ain't Nothin' But, because Claude was told to pass over places already suggested. The new account got Bella Italia in a "hidden-gem" summary, next to a line saying no hidden gem was found. LGBTQ+ check L3 said Marylebone has no LGBTQ+ bar; City Of Quebec is there, just out of reach of the dinner picked first.
- **Rule:** Claude only chooses between venues that score within 5 points of the best (`worthPicking()` in `build.ts`). Variety is a choice between those, never a reason for a weaker match. A prompt can be ignored, so the shortlist enforces it.
- **Rule:** No high-street chain is picked while anywhere else fits, except on a £ night. A chain priced at the budget level doesn't push out good places one level below.
- **Rule:** The summary is checked against the venues picked: hidden gem, rooftop, live music, the day and the area (`guestIntro()` in `reasons.ts`). Our own line says where the night really is (`nightBlurb()`).
- **Rule:** Earlier stops leave room for LGBTQ+, rooftop and live music too, as L-020 did for music, Hidden gem and Aesthetic.
- **How:** Curation key `v9`. Nights already planned keep their picks (`storedRow()` in `curate.ts`).
- **Tested on the live venues, 31 Dec:** 72 nights in 12 areas, 60 times each with a random pick from the shortlist. LGBTQ+ found on 67% (48% before), rooftop 83% (64%), live music 75% (63%). Chains: none, except O'Neill's on live music nights with nowhere else.
- **Limits:** Not tried with Claude's own picks before release. A score is only as good as its data, and some prices are wrong (Côte, Flat Iron, Be At One).
- **Status:** Built 31 Dec.

### L-023 The area they chose counts for much more
- **Evidence:** 31 Dec, preview of L-022. Test 3 (Mayfair, steak) always gave Beast in Marylebone. It scored 23.5 to The Guinea Grill's 15.3, and location was worth 3 points at most. The founder asked for location to count heavily.
- **Rule:** A venue in the chosen neighbourhood (`inNeighbourhood()` in `build.ts`: its label, or within 0.5 km of the centre) scores 10 more, about two of their other answers. Of the venues that fit about as well as the best, only the ones in the neighbourhood are picked, when there are any.
- **Rule:** Nearby can't rescue a venue that's wrong for the night: no extra points for one scored 0 for who's coming or the energy. Without this, Test 1 went back to Bar Remo.
- **Tested on the live venues:** stops in the area by name went from 72% to 88% on 120 nights. L-022's figures didn't change.
- **Limits:** less variety. Some nights now have one pick for a stop, with the rest as swaps. Labels are still wrong in places: Kadie's is in Swallow Street, Mayfair, but labelled Soho.
- **Status:** Built 31 Dec.

### L-024 Check that Claude's picks reach the page, not only that a plan shows
- **Evidence:** 31 Dec, straight after L-022 went live. Looking up older versions' picks used `.in()`, which doesn't escape the quotes in a search key, so every read failed without an error. Plans showed our own ranking and standard wording, Claude ran twice for each plan, and the daily limit went twice as fast.
- **Rule:** Look up stored picks one key at a time (`storedRow()` in `curate.ts`), and log a failed read.
- **Rule:** After any change to `curate.ts`, plan one night signed in on the live site. The summary should be in Claude's words, and the logs should show one `[curate]` line for that night, not two.

### L-025 Ask each thing once, and start stops when people can book
- **Evidence:** 31 Dec, the founder's notes. The form asked for dancing twice (kind of night, then energy), and Pub sat among the energies. Stops started at times like 10.45pm, and 45 minutes could pass between drinks and dancing for a 4-minute walk, because the walk was added to 10.30pm, the earliest a club makes sense.
- **Rule:** Energy is Chilled or Buzzy. Pub and DJ are vibes, offered when the night has drinks (`vibeOptionsFor()`). Music is asked whenever the night has dancing. Older nights keep Pub and Dancing as energies, and `asksPub()` reads both.
- **Rule:** Stops start on the hour or half hour (`arriveAt()` in `build.ts`). Up to ten minutes over, the stop before ends sooner. Otherwise it runs on to the next half hour (`settle()`), so there's no gap. The guest's own booking time always wins.
- **Rule:** The line on why we picked somewhere never repeats times or walks the page already shows.
- **Rule:** A DJ isn't live music, and nor is drag or cabaret. Of 32 venues tagged both live music and dancing, most are real gig venues; four cabaret and drag venues were corrected.
- **Tested:** 31 Dec, on invented bars with one made for each choice: Chilled, Buzzy, Pub, DJ, Live music, Hidden gem and Aesthetic each led to their own bar on 1,080 of 1,080 nights (three budgets, five groups). At £££, Buzzy leads to a bar with a DJ or a rooftop, by the 7.2 grid. Three cases and a Pub and DJ check added to the recommendation test.
- **Rule:** A pub or a DJ asked for by name is a must at the drinks, and earlier stops leave room for it. When nowhere fits, `barNote()` says so.
- **Rule:** A bar is right for Chilled by its noise score, not because it's a cocktail bar: Mr Fogg's Residence is one, and it's loud.
- **Still open:** R&B clubs are few (19 of 54 nights find one; the page says so on the rest). That's venue data, not the engine.
- **Status:** Live from 31 Dec. Tested on the live venues first: 521 of 568 checks (92%).

### L-026 Check a venue is open before trusting its score
- **Evidence:** 1 Jan 2027. R&B and hip-hop nights (27 areas, ££ and £££) found a matching club on 19 of 54, and 7 of those had closed: The LA Club, Wyld, Mahiki, No.41 and others. Google's check of 30 December already had some of them.
- **Root causes:** Foursquare keeps closed venues listed for years, and the results of `check:closed` were saved as a file (`closed-check-2026-12-30.csv`) but not applied until 1 January (169 unpublished).
- **Rule:** Run `check:closed -- --apply` after each import. Clubs change name and close more than anywhere else, so look up a club before raising its score.
- **Status:** Nine clubs are on the closed list and four more count as R&B and hip-hop. 23 of 54 nights now find one, all open. Still none for Camden, King's Cross, Notting Hill, Dalston or Hackney.

## Venue corrections from testing

What testers found out about real venues. Apply these as hand-set values (and blocked tags once L-004 allows it).

| Venue | What we learnt | Source |
| --- | --- | --- |
| Bar Remo | Mayfair (2 Princes St), not Carnaby. Loud and busy on Regent St: not chilled, romantic or hidden. | QA1 T1 |
| Elysée | Greek, lively. £30–60 a head. Fitzrovia. Not for a chilled date. | QA1 T2, T7 |
| The Windmill (6–8 Mill St) | A Mayfair pub, not Carnaby. Good rooftop pick for groups. | QA1 T2 |
| The Social | R&B and hip-hop nights not confirmed. Closes 1am. | QA1 T2 |
| The Coburg Bar | Takes no bookings: walk-in only. Risky for groups. | QA1 T3 |
| Connaught Bar | A better celebration pick than The Coburg Bar next door. | QA1 T3 |
| Fabric | A warehouse club in Clerkenwell: not glamorous, not a Mayfair celebration. House is right. | QA1 T3 |
| Maddox Club | Mayfair (Mill St), house music, a celebration club. | QA1 T3 |
| Mr Fogg's Tavern | Good for groups of colleagues. Not glamorous. | QA1 T4 |
| Cahoots | No live music on Tuesdays. A table-booking bar for groups, not solo. | QA1 T5 |
| Ain't Nothin' But | Live blues every night, bar seating: solo-friendly. | QA1 T5 |
| The Williams Ale & Cider House | Part of a chain: not a hidden gem. | QA1 T6 |
| GŌNG Bar (the Shard) | London Bridge. Rooftop and aesthetic, but not for a Marylebone night. | QA1 T7 |
| Blame Gloria, Freud | No live music. Both in Covent Garden, not Soho. | Live test, 22 Dec |
| Sway Bar | Website is a 404: check it's still open. | Live test, 22 Dec |
| Phonox | House and techno, not chart and party. | QA1 T8 |
| **To add** | Bocca di Lupo (Soho, Italian), Aqua Kyoto (Regent St, Japanese), Gunpowder Spitalfields (Indian), Orrery (Marylebone, French), Arepa & Co (Market Row, Brixton), Dogstar (Coldharbour Lane, Brixton, chart and party). | QA1 |

## Decisions needed

1. ~~Dinner length~~: spec 7.3 (decided 15 Dec).
2. **What counts as "in the area".** Now 1.3 km from the centre (the eval checks 1.2 km). Per-area boundaries would be more accurate.
3. **Budget mapping.** Foursquare's price tiers against our per-night bands (L-007).
4. ~~Short cab hops~~: show cab, as the founder asked (15 Dec).
5. **Music by night.** Where do club line-ups come from (venue websites, listings sites, or by hand for the launch areas)?
6. **Rooftop.** Applied to the drinks stop when there is one (15 Dec); confirm in the next QA round.

## Form bugs found in testing (not the engine)

- The step counter jumps from "4 of 6" to "4 of 7" after choosing the kind of night. **Fixed 15 Dec:** the details step counts until it's known not to be needed, so it reads "of 7" from the start.
- The travel answer carries over from the previous plan. **Fixed 15 Dec:** the form no longer pre-selects Tube; travel must be chosen each time.
- A small change in the AI chat replaced every venue and saved a second copy in My nights (D-48). **Fixed 15 Dec:** `stopsToRepick()` in `chat.ts` keeps the venues a change doesn't touch (a new time keeps all, a new cuisine re-picks dinner only), and the saved night moves to the new answers instead of being copied.

## What's working (keep it working)

Budget fitted 15 of 16 venues. Pubs work well (T4, T8). Italian and steak dinners matched (T1, T3). Stops were close together in T2, T6 and T8. Cab times showed in T7.

## Suggested order of fixes

1. ~~**Engine musts (no new data)**~~: done 15 Dec, 60% → 81% (L-001, L-002, L-006, L-007, L-008 travel, L-010, L-011).
2. **Engine round 2:** the spec 7.2 energy-plus-budget grid (L-013), honest booking labels (L-008), a full tiered score (L-003).
3. **Data:** extend and run Claude tagging on all venues, with AI tags replacing keyword tags (L-004); add the must-have venues (L-009); relabel areas from postcodes (L-002); correct the venues above.
4. **Music by night** once a source is chosen (L-005).
5. **The next QA round** on the same 8 briefs plus new ones, scored the same way, to confirm the founder's average moves up from 4/10.
