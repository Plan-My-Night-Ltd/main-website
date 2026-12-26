// High-street chains (L-014): fine to suggest when money's tight, never the best we can
// do otherwise. By name, because Claude's chain judgement covers few venues so far and
// also flags small London groups (Bancone, Dishoom) that make a good night out.
const highStreet =
  /^(ask italian|all bar one|be at one|bella italia|bill'?s( restaurant)?|brewdog|caff[eè] concerto|caf[eé] rouge|c[oô]te( brasserie)?|five guys|franco manca|giraffe|gbk|gourmet burger kitchen|honest burgers|itsu|las iguanas|nando'?s|o'?neill'?s|papa john'?s|pizza ?express|pizza hut|prezzo|revolution|simmons( bar)?|slug (&|and) lettuce|tgi friday'?s?|wagamama|wahaca|wasabi|yo!? ?sushi|zizzi)\b|wetherspoon/i;

export function isHighStreetChain(name: string): boolean {
  return highStreet.test(name.replace(/[’‘]/g, "'").trim());
}
