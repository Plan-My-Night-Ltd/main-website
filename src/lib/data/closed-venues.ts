// Venues that have closed for good, checked by a person, by slug (D-56). Never suggested,
// whatever Foursquare or Google say. `npm run check:closed` finds the rest and unpublishes
// them, these included. Say where it was confirmed.
export const closedVenues = new Set([
  "mister-nice", // OpenTable lists it as permanently closed (Varun, 28 Dec 2026)
  "botwa", // its own website: ceased operating
  "lio", // its own website: the London venue has closed
  "lio-london", // the same place, listed twice
  "urban-golf", // its own website: Smithfield's last day was 25 July 2026
  "raffles", // permanently closed (Varun, 1 Jan 2027); Google says so too
  // Clubs found closed when the R&B nights were checked, 1 Jan 2027 (L-026).
  "mahiki", // closed in 2021 (Wikipedia, London Night Guide)
  "mahiki-kensington", // closed in 2019; Google says closed
  "amika-london", // All In London, Yelp and Foursquare list it as closed
  "dstrkt-vip-area", // London Night Guide and Google: closed
  "wyld", // London Night Guide: closed
  "no-41", // moved from Conduit Street to Kensington, then closed (Lux Guest List, Licklist)
  "no-41-kensington", // the same club's last address
  "the-la-club", // becoming a Nancy Spains pub, December 2026 (CAMRA)
]);
