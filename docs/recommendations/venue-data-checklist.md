# Venue data checklist (spec 7.5, deliverable D-33)

Every form answer needs a venue field behind it, or the plan can't match it. This maps each answer in spec 7.5 to the field we hold, how many of the 2,860 published venues have it (counted 15 Dec 2026), and what's left to do. Read it with [LEARNINGS.md](LEARNINGS.md).

| Form answer | Spec field | Where we hold it | Coverage | Status |
| --- | --- | --- | --- | --- |
| Area, Walk/Tube/Cab | location, nearest station | `lat`, `lng`, `area_slug`, `nearest_tube` (import) | Location: all. Nearest Tube: 2,578 (90%) | Done. Area labels come from the nearest area centre, so the engine ranks by distance instead (L-002). |
| Date night | romantic / intimate | `ai_energy` (chilled) and the `romantic` tag | Claude: 63. Keyword tag: 409, unreliable | Needs the full tagging run. |
| Celebration | `celebration_friendly` | `ai_celebration` | 63 (Claude) | Needs the full tagging run. Spec says hand-checked: spot-check the top venues per area after it. |
| Just me | `solo_friendly` | `ai_solo_friendly` | 63 (Claude) | Needs the full tagging run. |
| Kind of night, Energy | `venue_type`, `energy` | `type` (restaurant, bar, club) plus the 7.2 grid in `build.ts` (cocktail bar, pub, lively bar, late DJ bar, hotel bar from categories and tags); `ai_energy` | Type: all. Energy: 63 | Engine done 15 Dec (L-013). Energy needs the full tagging run; until then the keyword tags stand in. |
| Budget band | `price_tier` | `price_band` (Foursquare), `ai_price_band` (Claude, where Foursquare has none) | 2,391 (84%) | Done. Open question on how Foursquare's per-visit tiers map to our per-night bands (L-007). |
| Vibe | `vibe_tags` | `vibe_tags` (hand), `ai_tags` (Claude), `auto_vibe_tags` (keywords); rooftop from evidence in name, tags and setting | Aesthetic 36 keyword + 25 Claude; hidden gem 49 + 10; live music 100 + 10 | Thin. Aesthetic never comes from a feed (spec 5), so it depends on the tagging run. |
| Food | `cuisine` | `cuisine` (hand), `ai_cuisine` (Claude), else the first Foursquare category | Hand: 0. Claude: 23 of 1,449 restaurants. Category: all | Works on the category today (cuisine 6/6 in the eval). The tagging run makes it exact. |
| Music | `music_primary`, `music_secondary` | `music_tags` (hand), `ai_music_tags` (Claude), `auto_music_tags` (keywords) | Keyword: 143 bars and clubs | Needs the tagging run; music is the weakest check in the eval (L-005). |
| Late stops and timings | `late_licence_until`, opening hours | `venue_hours` (Foursquare) | Hours: 20,655 rows; most venues | Hours done. No `late_licence_until` yet: "late" means open past 1am by the hours (L-006). |
| Venue pop-up | photos | Google Places, fetched live per venue (`/api/venue-photo`) | Any venue Google matches | Live. The venue's own photos come first, matched on our name or Google's; a guest's only when it has none. In a sample of 160 on 31 Dec: 136 the venue's own, 20 a guest's, 4 none. |
| Venue pop-up | `instagram_handle` | `instagram_handle` (Foursquare, monthly import) | 972 with a handle; 1,343 looked up with none; 545 not yet looked up | `npm run fetch:instagram` covers the 545 for about $10. |
| Venue pop-up | `dress_code` | `dress_code` (hand) | 0 | Gap. Spec 5 says from venue websites: hand entry for the launch-area top picks, or a Claude pass over venue websites. The pop-up shows "No dress code listed" until then. |
| Venue pop-up | menu (spec 13.4) | `menu_url` (Foursquare `menu`, monthly import) | 0 until the migration and the next import | Apply `20261216000000_menu_url.sql`; the 15 Jan import fills it at no extra cost. |
| Booking | `booking_link` | `booking_url`, `booking_platform`, `accepts_reservations` | 461 | Decides "Book a table" or "Walk-in" on the plan (spec 13.4). |

## What closes most of the gaps

One job: tag every venue with Claude (`npm run tag:venues`, about $20 for 2,860 on Opus 5.5). It fills energy, solo, celebration, main cuisine, chain, largest group, bookings, music and the vibe tags, and once every venue is tagged the keyword tags stop competing (L-004). After it, spot-check celebration and solo on the launch areas' top picks, as spec 5 asks, and record a run with `npm run eval:plans -- --record`.

Still needing a person: dress codes, late licences, and the hand checks spec 5 asks for.
