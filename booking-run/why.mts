import { writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
const sites = ["https://www.theaxepub.com/", "https://www.thehanbury.co.uk/", "https://www.bonedaddies.com/location/bermondsey/", "https://red-hand.co.uk/", "https://www.28churchrow.com/", "https://earlofessex.net/", "https://www.therealgreek.com/book-a-table/", "https://www.palm-court.co.uk/sevenrooms", "https://www.theoldcrownpublichouse.com/reservations"];
const tries = ["https://eu.sevenrooms.com/reservations/therealgreekcoventgarden", "https://www.sevenrooms.com/explore/therealgreekcoventgarden/reservations/create/search", "https://www.sevenrooms.com/reservations/therealgreekcoventgarden", "https://www.sevenrooms.com/explore/palmcourtlangham/reservations/create/search"];
const browser = await chromium.launch({ channel: "chrome" });
const out: unknown[] = [];
const pat = /dojo|walkup|sevenrooms|resdiary|opentable/i;
for (const u of sites) {
  const c = await browser.newContext({ locale: "en-GB" }); const p = await c.newPage(); const seen = new Set<string>();
  c.on("request", (r) => { if (/dojo\.app|walkup\.co|sevenrooms\.com|resdiary/i.test(r.url()) && !/\.(js|css|png|svg|woff2?)(\?|$)/.test(r.url())) seen.add(r.url().slice(0, 260)); });
  try {
    await p.goto(u, { waitUntil: "domcontentloaded", timeout: 30000 }); await p.waitForTimeout(6000);
    const links = (await p.evaluate(() => [...document.querySelectorAll("a,iframe")].map((a) => `${(a as HTMLElement).innerText?.trim().slice(0, 30)} > ${(a as HTMLAnchorElement).href || (a as HTMLIFrameElement).src}`))).filter((l) => pat.test(l)).slice(0, 12);
    const href = links.map((l) => l.split(" > ")[1]).find((h) => /dojo|walkup/.test(h));
    let shows = ""; 
    if (href) { const q = await c.newPage(); await q.goto(href, { timeout: 30000, referer: u }); await q.waitForTimeout(9000); shows = `${q.url()} :: ${(await q.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 200)}`; }
    out.push({ u, links, requests: [...seen].slice(0, 8), shows, text: (await p.evaluate(() => document.body?.innerText ?? "")).replace(/\s+/g, " ").slice(0, 300) });
  } catch (e) { out.push({ u, error: (e as Error).message.slice(0, 150) }); }
  await c.close();
}
for (const u of tries) { const p = await browser.newPage(); try { const r = await p.goto(u, { timeout: 30000 }); await p.waitForTimeout(9000); out.push({ u, status: r?.status(), at: p.url(), text: (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 160) }); } catch (e) { out.push({ u, error: (e as Error).message.slice(0, 120) }); } await p.close(); }
await browser.close();
writeFileSync("booking-run/why.json", JSON.stringify(out, null, 1));
