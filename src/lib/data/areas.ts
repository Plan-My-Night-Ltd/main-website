import type { Area } from "@/lib/types";

// Same rows as supabase/seed.sql, plus draft blurbs.
export const areas: Area[] = [
  {
    slug: "soho",
    name: "Soho",
    region: "central",
    lat: 51.5136,
    lng: -0.1365,
    blurb:
      "Narrow streets, late kitchens and bars stacked above and below each other. The easiest place in London to turn dinner into a long night without getting in a cab.",
  },
  {
    slug: "mayfair",
    name: "Mayfair",
    region: "central",
    lat: 51.5095,
    lng: -0.1475,
    blurb:
      "Hotel bars, white-tablecloth dining and the clubs with the strictest doors in town. Dress up and book ahead.",
  },
  {
    slug: "covent-garden",
    name: "Covent Garden",
    region: "central",
    lat: 51.5117,
    lng: -0.124,
    blurb:
      "Theatreland's pre-show dining and post-show cocktails. Busy early, calmer after eleven, and walkable from Soho.",
  },
  {
    slug: "fitzrovia",
    name: "Fitzrovia",
    region: "central",
    lat: 51.5185,
    lng: -0.138,
    blurb: "Charlotte Street's run of serious restaurants, with quieter bars on the side streets around it.",
  },
  {
    slug: "marylebone",
    name: "Marylebone",
    region: "central",
    lat: 51.5186,
    lng: -0.1517,
    blurb: "A village feel a few minutes from Oxford Street. Neighbourhood restaurants, wine bars and a gentler pace.",
  },
  {
    slug: "victoria",
    name: "Victoria",
    region: "central",
    lat: 51.4965,
    lng: -0.143,
    blurb: "Theatres, hotel bars and new restaurant courtyards around the station. Handy for Westminster and Belgravia.",
  },
  {
    slug: "carnaby",
    name: "Carnaby",
    region: "central",
    lat: 51.5139,
    lng: -0.1398,
    blurb: "Kingly Court's stacked restaurants and the lanes off Carnaby Street. Easy, lively, and right next to Soho.",
  },
  {
    slug: "shoreditch",
    name: "Shoreditch",
    region: "east",
    lat: 51.5246,
    lng: -0.0786,
    blurb:
      "Warehouse clubs, natural wine and small-plates kitchens. More relaxed about dress codes, and the music runs later than anywhere central.",
  },
  {
    slug: "clerkenwell",
    name: "Clerkenwell",
    region: "east",
    lat: 51.5225,
    lng: -0.104,
    blurb: "Old pubs, chef-owned restaurants and Exmouth Market. Grown-up and unhurried, close to the City.",
  },
  {
    slug: "hackney",
    name: "Hackney",
    region: "east",
    lat: 51.5458,
    lng: -0.055,
    blurb: "Wine bars under railway arches, Broadway Market and a crowd that goes out locally. Casual and late.",
  },
  {
    slug: "dalston",
    name: "Dalston",
    region: "east",
    lat: 51.547,
    lng: -0.075,
    blurb: "Basement clubs, rooftop bars and Turkish grills on Kingsland Road. London's most reliable late-night strip.",
  },
  {
    slug: "bethnal-green",
    name: "Bethnal Green",
    region: "east",
    lat: 51.527,
    lng: -0.055,
    blurb: "Columbia Road by day, small bars and old boozers by night. Low-key, local and good value.",
  },
  {
    slug: "wapping",
    name: "Wapping",
    region: "east",
    lat: 51.506,
    lng: -0.06,
    blurb: "Riverside warehouses and centuries-old pubs on the Thames. A quiet, atmospheric start to the evening.",
  },
  {
    slug: "kensington",
    name: "Kensington",
    region: "west",
    lat: 51.5004,
    lng: -0.1937,
    blurb: "Grand hotels, museum-quarter dining and the Royal Albert Hall. Polished and calm.",
  },
  {
    slug: "notting-hill",
    name: "Notting Hill",
    region: "west",
    lat: 51.5098,
    lng: -0.1967,
    blurb: "Pastel terraces, Portobello Road and long dinners at neighbourhood favourites. Best for dinner and drinks.",
  },
  {
    slug: "chelsea",
    name: "Chelsea",
    region: "west",
    lat: 51.4879,
    lng: -0.1683,
    blurb: "King's Road dining rooms, smart cocktail bars and a well-dressed crowd. Book the weekends.",
  },
  {
    slug: "fulham",
    name: "Fulham",
    region: "west",
    lat: 51.481,
    lng: -0.195,
    blurb: "Big pubs, terraces and a sociable crowd from Parsons Green to Fulham Broadway.",
  },
  {
    slug: "hammersmith",
    name: "Hammersmith",
    region: "west",
    lat: 51.4927,
    lng: -0.2249,
    blurb: "Riverside pubs by the bridge, the Apollo for gigs and the Lyric for theatre.",
  },
  {
    slug: "brixton",
    name: "Brixton",
    region: "south",
    lat: 51.4627,
    lng: -0.1156,
    blurb: "Brixton Village kitchens, live music at the Academy and bars that stay full late. Loud in the best way.",
  },
  {
    slug: "borough",
    name: "Borough",
    region: "south",
    lat: 51.5011,
    lng: -0.0942,
    blurb: "Borough Market, wine bars under the railway and some of London's best small restaurants.",
  },
  {
    slug: "bankside",
    name: "Bankside",
    region: "south",
    lat: 51.5073,
    lng: -0.0984,
    blurb: "Tate Modern, the Globe and riverside terraces. Walk across the Millennium Bridge to the City.",
  },
  {
    slug: "bermondsey",
    name: "Bermondsey",
    region: "south",
    lat: 51.4979,
    lng: -0.079,
    blurb: "Bermondsey Street's restaurants and the taprooms of the Beer Mile. Relaxed, foodie and close to Tower Bridge.",
  },
  {
    slug: "peckham",
    name: "Peckham",
    region: "south",
    lat: 51.4741,
    lng: -0.0694,
    blurb: "Rooftop bars with skyline views, Rye Lane and a creative late-night scene.",
  },
  {
    slug: "clapham",
    name: "Clapham",
    region: "south",
    lat: 51.462,
    lng: -0.138,
    blurb: "Clapham High Street's bars and the restaurants around the Common. Busy, young and sociable at weekends.",
  },
  {
    slug: "south-bank",
    name: "South Bank",
    region: "south",
    lat: 51.5065,
    lng: -0.1155,
    blurb:
      "Riverside dining with the best views of the city, then a short walk over Waterloo Bridge to the West End when you want to keep going.",
  },
  {
    slug: "camden",
    name: "Camden",
    region: "north",
    lat: 51.5392,
    lng: -0.1426,
    blurb: "Live music venues, the market and pubs with history. A rock-and-roll night more than a polished one.",
  },
  {
    slug: "islington",
    name: "Islington",
    region: "north",
    lat: 51.5362,
    lng: -0.1031,
    blurb: "Upper Street's long line of restaurants, theatres and bars. Easy to fill a whole evening on one road.",
  },
  {
    slug: "kings-cross",
    name: "King's Cross",
    region: "north",
    lat: 51.5308,
    lng: -0.1238,
    blurb: "Granary Square and Coal Drops Yard: canal-side terraces, open kitchens and big-room clubs nearby.",
  },
  {
    slug: "hampstead",
    name: "Hampstead",
    region: "north",
    lat: 51.5568,
    lng: -0.178,
    blurb: "Village pubs, quiet dining rooms and a walk on the Heath. London at its most unhurried.",
  },
  {
    slug: "stoke-newington",
    name: "Stoke Newington",
    region: "north",
    lat: 51.5625,
    lng: -0.074,
    blurb: "Church Street's independent restaurants and friendly pubs. Neighbourly and laid-back.",
  },
];

/** The areas shown first, on the form and everywhere else, in the founder's order. */
const firstAreaSlugs = [
  "soho",
  "covent-garden",
  "mayfair",
  "clapham",
  "notting-hill",
  "chelsea",
  "shoreditch",
  "kings-cross",
  "brixton",
  "camden",
  "islington",
];

/**
 * Every area on the site, in the order they're shown. After the first ones, it's where Londoners
 * and visitors go most to eat, drink and dance: the Greater London Authority's night-time footfall
 * (2023), then Time Out's best restaurants and clubs and the UK's Top 50 Cocktail Bars (all 2026).
 * Areas with fewer than 50 venues are left out (Wapping and Hampstead). They stay in `areas`,
 * so nights already planned there, and the venues themselves, still work.
 */
export const shownAreaSlugs = [
  ...firstAreaSlugs,
  "borough",
  "south-bank",
  "dalston",
  "fitzrovia",
  "peckham",
  "hackney",
  "marylebone",
  "clerkenwell",
  "bankside",
  "bermondsey",
  "bethnal-green",
  "kensington",
  "victoria",
  "hammersmith",
  "fulham",
  "stoke-newington",
];

/** How many the form's first screen shows before "See all". */
export const formAreaCount = firstAreaSlugs.length;

/**
 * Areas shown as part of another one. The database keeps its own label (the import still uses it);
 * guests see the bigger area. Nights planned under the old name keep working.
 */
const partOf: Record<string, string> = { carnaby: "soho" };

/** The area a venue is shown in: "soho" for a venue labelled "carnaby". */
export const shownArea = (slug: string): string => partOf[slug] ?? slug;

/** Every database label an area covers: "soho" and "carnaby" for "soho". */
export const labelsIn = (slug: string): string[] => [slug, ...Object.keys(partOf).filter((p) => partOf[p] === slug)];

/** What the venue import covers when it isn't told which areas (scripts/import-venues.mts). */
export const launchAreaSlugs = ["soho", "mayfair", "covent-garden", "shoreditch", "south-bank"];

export const regionLabel = {
  central: "Central",
  east: "East",
  south: "South",
  west: "West",
  north: "North",
} as const;

/** "Soho" for "soho". Safe in the browser (unlike venues.ts, which talks to the database). */
export function areaName(slug: string): string | undefined {
  return areas.find((a) => a.slug === slug)?.name;
}
