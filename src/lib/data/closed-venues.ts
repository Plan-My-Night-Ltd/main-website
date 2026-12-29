// Venues that have closed for good, checked by a person, by slug (D-56). Never suggested,
// whatever Foursquare or Google say. `npm run check:closed` finds the rest and unpublishes
// them, these included. Say where it was confirmed.
export const closedVenues = new Set([
  "mister-nice", // OpenTable lists it as permanently closed (Varun, 28 Dec 2026)
  "botwa", // its own website: ceased operating
  "lio", // its own website: the London venue has closed
  "lio-london", // the same place, listed twice
  "urban-golf", // its own website: Smithfield's last day was 25 July 2026
]);
