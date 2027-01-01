// Opens a venue's website in a real browser and finds where its booking button goes. It reads
// pages and taps booking buttons, nothing else: it never types, submits a form or accepts
// cookies, and a site that refuses it is left alone. Pages a site's robots.txt closes to bots are
// never opened (robots.mts); where a button leads is still noted, as the address is on the button.

import type { Browser, BrowserContext, Page, Request } from "playwright-core";
import { branchWords, cleanBookingUrl, detectAllBookings, pickBranch, platformFromName, type BookingPlatform, type DetectedBooking } from "../../src/lib/booking/platforms.ts";
import { BOT_AGENT, mayOpen } from "./robots.mts";

export type Target = { id: string; slug: string; name: string; type: string; area?: string; address: string | null; website: string; /** When sister venues share its site and part of its name: the words only it has. */ tells?: string[] };

export type Found = {
  /** platform: this venue's page on OpenTable and the like. hosted: another booking system's page. own: a booking page on its own site. */
  kind: "platform" | "hosted" | "own";
  url: string;
  platform: BookingPlatform | null;
  platformId: string | null;
  on: string; // the page it was found on
  says?: string; // what the booking page calls itself, to check it's the right place
};
export type Result = Found | { kind: "unclear"; options: string[] } | { kind: "none"; outside?: string[] } | { kind: "failed"; why: string };

const PAGE_MS = 20_000;
const SETTLE_MS = 3_000;
const VENUE_MS = 100_000;
const MAX_PAGES = 4; // on one site, the first page included
const MAX_TAPS = 3;

const booky = /\b(book|booking|bookings|reserve|reservation|reservations)\b|\bfind a table\b/i;
// Booking something other than a table.
const notTable = /gift|voucher|event|part(y|ies)|private|hire|christmas|xmas|new year|hotel|\brooms?\b|\bstay|class|ticket|deliver|order|career|facebook|cook ?book|book club|cancel|manage|terms|policy|wedding|meeting|brunch/i;
const ownBookingPath = /\/(book|book-now|book-online|book-a-table|book-table|booking|bookings|reserve|reserve-a-table|reservation|reservations|table-bookings?|make-a-(booking|reservation))(\.html?|\.php)?\/?$/i;

// Booking systems with no id we can read. The page the button opens is saved as it is.
const bookingHosts = /(^|\.)(opentable\.[a-z.]+|sevenrooms\.com|resy\.com|resdiary\.com|exploretock\.com|thefork\.[a-z.]+|bookings\.designmynight\.com|quandoo\.[a-z.]+|tablein\.com|eveve\.com|favouritetable\.com|dojo\.app|zonal\.co\.uk|tablepath\.com|mozrest\.com|superbexperience\.com|nowbookit\.com|tablecheck\.com|tableagent\.com|simpleerb\.com|guestplan\.com|liveres\.co\.uk|bookatable\.[a-z.]+|stampede\.ai|walkup\.co|useyourlocal\.com)$/i;

const host = (link: string) => { try { return new URL(link).hostname.replace(/^www\./, ""); } catch { return ""; } };
const secure = (link: string) => cleanBookingUrl(link).replace(/^http:/i, "https:");
const plainUrl = (link: string) => { try { const u = new URL(link); u.hash = ""; return u.toString(); } catch { return link; } };

type Button = { text: string; href: string; index: number };

/** Every link and button on the page that talks about booking, likeliest first. */
async function bookingButtons(page: Page): Promise<Button[]> {
  const all = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("a, button, [role=button]")].map((el, index) => ({
      index,
      text: (el.innerText || el.getAttribute("aria-label") || el.title || "").trim().slice(0, 60),
      href: el instanceof HTMLAnchorElement ? el.href : "",
      submits: el instanceof HTMLButtonElement && el.type === "submit" && Boolean(el.form),
    })),
  );
  const rank = (b: Button) => (/table/i.test(b.text) ? 0 : /^(book|reserve)( now| online)?$|^reservations?$|^bookings?$/i.test(b.text) ? 1 : 2);
  return all
    .filter((b) => !b.submits && (booky.test(b.text) || ownBookingPath.test(b.href.split(/[?#]/)[0])) && !notTable.test(b.text) && !/^(mailto|tel):/i.test(b.href))
    .sort((a, b) => rank(a) - rank(b));
}

async function open(context: BrowserContext, link: string): Promise<{ page: Page; seen: Set<string> } | string> {
  const page = await context.newPage();
  const seen = new Set<string>();
  // A booking widget names its restaurant in what it loads. Listening to every tab keeps the
  // address of a booking page that opens in a new one, even when it won't load for us.
  const note = (r: Request) => seen.add(r.url());
  context.on("request", note);
  page.on("close", () => context.off("request", note));
  page.on("dialog", (d) => void d.dismiss().catch(() => {}));
  try {
    if (!(await mayOpen(link))) { await page.close(); return "asks bots to stay out"; }
    const res = await page.goto(link, { waitUntil: "domcontentloaded", timeout: PAGE_MS });
    // A redirect can end somewhere with rules of its own.
    if (!(await mayOpen(page.url()))) { await page.close(); return "asks bots to stay out"; }
    if (res && res.status() >= 400) { await page.close(); return `status ${res.status()}`; }
    await page.waitForLoadState("networkidle", { timeout: SETTLE_MS }).catch(() => {});
    return { page, seen };
  } catch (e) {
    await page.close().catch(() => {});
    return (e as Error).message.split("\n")[0].slice(0, 120);
  }
}

/** Every booking-platform link the page shows, embeds or has loaded. */
async function linksOn(page: Page, seen: Set<string>): Promise<DetectedBooking[]> {
  const html = await Promise.all(page.frames().map((f) => f.content().catch(() => "")));
  return detectAllBookings([...seen, ...page.frames().map((f) => f.url()), ...html].join("\n"));
}

async function saysOn(page: Page): Promise<string | undefined> {
  for (const f of page.frames()) {
    if (!bookingHosts.test(host(f.url()))) continue;
    const text = await f.evaluate(() => `${document.title} ${document.body?.innerText ?? ""}`).catch(() => "");
    const short = text.replace(/\s+/g, " ").trim().slice(0, 140);
    if (short) return short;
  }
  return undefined;
}

/** refused: addresses this session asked for and didn't open, because robots.txt says not to. */
async function look(context: BrowserContext, v: Target, refused: string[]): Promise<Result> {
  const site = host(v.website);
  const queue = [v.website];
  const visited = new Set<string>();
  const outside = new Set<string>();
  let unclear: string[] | undefined;
  let own: Found | undefined;
  let firstError: string | undefined;

  const settle = async (page: Page, seen: Set<string>): Promise<Found | null> => {
    const links = await linksOn(page, seen);
    if (!links.length) return null;
    const mine = pickBranch(links, { name: v.name, area: v.area, address: v.address });
    if (!mine) { unclear ??= links.map((l) => l.url).slice(0, 12); return null; }
    return { kind: "platform", url: secure(mine.url), platform: mine.platform, platformId: mine.id, on: page.url(), says: await saysOn(page) };
  };
  const hosted = (link: string, on: string, says?: string): Found => ({ kind: "hosted", url: secure(link), platform: platformFromName(host(link)) ?? "other", platformId: null, on, says });

  while (queue.length && visited.size < MAX_PAGES) {
    const link = plainUrl(queue.shift()!);
    if (visited.has(link)) continue;
    visited.add(link);
    const opened = await open(context, link);
    if (typeof opened === "string") { firstError ??= opened; continue; }
    const { page, seen } = opened;
    try {
      const here = await settle(page, seen);
      if (here) return here;
      const at = page.url();
      if (host(at).endsWith(site) && ownBookingPath.test(new URL(at).pathname)) {
        own ??= { kind: "own", url: plainUrl(at), platform: null, platformId: null, on: at, says: (await page.title()).slice(0, 140) };
      }
      const buttons = await bookingButtons(page);
      const follow: string[] = [];
      const systems = new Set<string>(); // pages on other booking systems
      for (const b of buttons) {
        const to = plainUrl(b.href);
        if (!/^https?:/i.test(to) || to === plainUrl(at)) continue;
        if (host(to) === host(at) || host(to).endsWith(`.${site}`)) follow.push(to);
        else if (bookingHosts.test(host(to)) && !/^\/?$/.test(new URL(to).pathname + new URL(to).search)) systems.add(to);
        else outside.add(host(to));
      }
      // More than one is a group's list of branches: no telling which is this one.
      if (systems.size > 1) unclear ??= [...systems].slice(0, 12);
      if (systems.size && !unclear) return hosted([...systems][0], at);
      queue.unshift(...new Set(follow));

      // Buttons with no address of their own open the booking page by script: tap and see.
      const taps = buttons.filter((b) => !/^https?:/i.test(b.href) || plainUrl(b.href) === plainUrl(at)).slice(0, MAX_TAPS);
      for (const b of taps) {
        const popups: Page[] = [];
        const note = (p: Page) => popups.push(p);
        context.on("page", note);
        const before = page.url();
        refused.length = 0;
        await page.evaluate((i) => document.querySelectorAll<HTMLElement>("a, button, [role=button]")[i]?.click(), b.index).catch(() => {});
        await page.waitForTimeout(SETTLE_MS);
        context.off("page", note);
        for (const p of popups) {
          await p.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {});
          // A tab closed to bots never loads, so its address is the one it asked for.
          const to = /^https?:/i.test(p.url()) ? p.url() : (refused.at(-1) ?? p.url());
          const got = await settle(p, new Set([to]));
          const says = await saysOn(p);
          await p.close().catch(() => {});
          if (got) return { ...got, on: before };
          if (bookingHosts.test(host(to)) && !unclear) return hosted(to, before, says);
          if (host(to) === host(before)) queue.unshift(to);
          else if (/^https?:/i.test(to)) outside.add(host(to));
        }
        const got = await settle(page, seen);
        if (got) return { ...got, on: before };
        const asked = popups.length ? undefined : refused.at(-1);
        if (asked && bookingHosts.test(host(asked)) && !unclear) return hosted(asked, before);
        if (plainUrl(page.url()) !== plainUrl(before)) {
          if (bookingHosts.test(host(page.url())) && !unclear) return hosted(page.url(), before);
          if (host(page.url()) === host(before)) queue.unshift(page.url());
          break; // the page moved on, so the other buttons are gone
        }
      }
    } finally {
      await page.close().catch(() => {});
    }
  }
  if (unclear) return { kind: "unclear", options: unclear };
  if (own) return own;
  if (firstError && visited.size === 1) return { kind: "failed", why: firstError };
  return { kind: "none", ...(outside.size ? { outside: [...outside].slice(0, 6) } : {}) };
}

/** Some venues' own buttons lead to a booking page that has been taken down. A page that only refuses robots is kept. */
async function takenDown(context: BrowserContext, link: string): Promise<boolean> {
  if (!(await mayOpen(link))) return false;
  const page = await context.newPage();
  try {
    const res = await page.goto(link, { waitUntil: "domcontentloaded", timeout: PAGE_MS });
    return res?.status() === 404 || res?.status() === 410;
  } catch {
    return false;
  } finally {
    await page.close().catch(() => {});
  }
}

async function lookAndCheck(context: BrowserContext, v: Target, refused: string[]): Promise<Result> {
  const found = await look(context, v, refused);
  return "url" in found && found.kind !== "own" && (await takenDown(context, found.url)) ? { kind: "unclear", options: [found.url] } : found;
}

/** A page of its own rather than a frame in one. A new tab has no frame yet when it first asks. */
function isWholePage(r: Request): boolean {
  try { return !r.frame().parentFrame(); } catch { return true; }
}

/** Where this venue's booking button goes, from a fresh browser session. */
export async function findBooking(browser: Browser, v: Target): Promise<Result> {
  const context = await browser.newContext({
    locale: "en-GB",
    timezoneId: "Europe/London",
    viewport: { width: 1280, height: 900 },
    userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version().split(".")[0]}.0.0.0 Safari/537.36 ${BOT_AGENT}`,
    acceptDownloads: false,
  });
  const refused: string[] = [];
  await context.route("**/*", async (r) => {
    const req = r.request();
    if (["image", "media", "font"].includes(req.resourceType())) return r.abort();
    // Covers what a tap opens, in this tab, a new one or a frame, as well as the pages we ask for.
    if (req.isNavigationRequest() && !(await mayOpen(req.url()))) {
      if (isWholePage(req)) refused.push(req.url());
      return r.abort();
    }
    return r.continue();
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      lookAndCheck(context, v, refused),
      new Promise<Result>((done) => { timer = setTimeout(() => done({ kind: "failed", why: "took too long" }), VENUE_MS); }),
    ]);
  } catch (e) {
    return { kind: "failed", why: (e as Error).message.split("\n")[0].slice(0, 120) };
  } finally {
    clearTimeout(timer);
    await context.close().catch(() => {});
  }
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Whether a link is surely this venue's, good enough to save unread. Hotels link their other
 * restaurants and groups their other branches, so a named id must share a word with the venue's
 * name, and a group's link (or the page it was on) must also say which branch.
 */
export function surelyTheirs(v: Target, found: Found): boolean {
  const id = squash(found.platformId ?? found.url);
  const says = (words: string[], text: string) => words.some((w) => text.includes(w));
  if (/[a-z]/.test(id) && !says(branchWords(v.name), id)) return false;
  if (!v.tells) return true;
  const which = [...v.tells, ...branchWords(v.area ?? ""), ...branchWords(v.address ?? "").filter((w) => !/\d/.test(w))];
  return says(which, id) || says(which, squash(found.on.replace(/^https?:\/\/[^/]+/, "")));
}

/** For a venue whose site other venues share: the words in its name that those with a similar name lack. */
export function tellsApart(name: string, others: string[]): string[] | undefined {
  const words = branchWords(name);
  const sisters = others.map(branchWords).filter((o) => o.some((w) => words.includes(w)));
  return sisters.length ? words.filter((w) => !sisters.some((o) => o.includes(w))) : undefined;
}
