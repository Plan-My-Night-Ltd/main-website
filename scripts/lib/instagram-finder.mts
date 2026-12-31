import { instagramHandle } from "../../src/lib/instagram.ts";

// Paths on instagram.com that aren't an account.
const notAccounts = new Set(["p", "reel", "reels", "tv", "stories", "explore", "accounts", "share", "sharer", "about", "legal", "developer", "directory", "web", "embed", "embed.js", "oauth", "static", "instagram", "username", "yourusername"]);

/** The Instagram accounts a page links to, most linked first. */
export function accountsIn(html: string): string[] {
  const seen = new Map<string, number>();
  const text = html.replace(/\\u002F/gi, "/").replace(/\\\//g, "/").replace(/&#x2F;|&#47;/gi, "/").replace(/%2F/gi, "/");
  for (const [, raw] of text.matchAll(/(?:^|[^a-z0-9-])(?:www\.)?instagram\.com\/(?:_u\/)?@?([A-Za-z0-9._]+)/gi)) {
    const handle = instagramHandle(raw.replace(/\.+$/, ""))?.toLowerCase();
    if (handle && !notAccounts.has(handle)) seen.set(handle, (seen.get(handle) ?? 0) + 1);
  }
  return [...seen].sort((a, b) => b[1] - a[1]).map(([h]) => h);
}

// Words that don't say which venue it is.
const common = new Set(["the", "and", "bar", "bars", "pub", "restaurant", "london", "cafe", "kitchen", "club", "house", "room", "rooms", "at", "of", "in", "on", "by", "co", "uk", "com", "www", "soho", "mayfair", "shoreditch", "camden", "brixton", "hackney", "chelsea", "fulham", "islington", "dalston", "peckham", "clapham", "borough", "kensington", "marylebone", "covent", "garden", "arms", "tavern", "inn", "grill", "food", "wine", "cocktail"]);
const plain = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().replace(/&/g, " and ");
const squash = (s: string) => plain(s).replace(/[^a-z0-9]/g, "");
const words = (s: string) => plain(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !common.has(w));

/** The account that's this venue's own, or undefined when none clearly is. */
export function ownAccount(name: string, website: string, handles: string[]): string | undefined {
  const whole = squash(name).replace(/^the/, "");
  const inName = words(name);
  const scored = handles.map((handle) => {
    const h = squash(handle);
    const hits = inName.filter((w) => h.includes(w)).length;
    if (whole.length > 3 && h.includes(whole)) return { handle, score: 3 };
    if (hits && hits === inName.length) return { handle, score: 2 };
    // "Dishoom Shoreditch" and @dishoom: the handle is how the name starts.
    if (h.replace(/^the/, "").length > 3 && whole.startsWith(h.replace(/^the/, "").replace(/(london|ldn|uk)$/, ""))) return { handle, score: 2 };
    // "Hawksmoor Air Street" and @hawksmoorrestaurants, on Hawksmoor's own site.
    if (inName[0]?.length > 5 && h.startsWith(inName[0]) && squash(website).includes(inName[0])) return { handle, score: 2 };
    if (inName.length > 1 && hits >= inName.length / 2 && inName.some((w) => w.length > 4 && h.includes(w))) return { handle, score: 1 };
    return { handle, score: 0 };
  });
  const best = scored.sort((a, b) => b.score - a.score)[0];
  if (best?.score) return best.handle;
  // Short names, like "Oma" or "KOL": the site is theirs and so is its one account.
  if (handles.length === 1) {
    const domain = squash(new URL(website).hostname.replace(/^www\./, "").split(".")[0]);
    const h = squash(handles[0]);
    const siteIsTheirs = domain.includes(whole) || (whole.length > 3 && whole.includes(domain)) || inName.some((w) => domain.includes(w));
    if (siteIsTheirs && (h.includes(whole) || h.includes(domain) || domain.includes(h))) return handles[0];
  }
  return undefined;
}
