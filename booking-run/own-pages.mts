// Temporary: opens each venue's own booking page and notes what is really there. Types and submits nothing.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { detectAllBookings } from "../src/lib/booking/platforms.ts";
type Page = { id: string; slug: string; name: string; url: string };
const queue: Page[] = JSON.parse(readFileSync("booking-run/own.json", "utf8"));
const out: unknown[] = [];
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-dev-shm-usage"] });
const ua = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version().split(".")[0]}.0.0.0 Safari/537.36 PlanMyNightsBot/1.0 (+https://www.planmynights.co.uk)`;
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
async function worker() {
  for (let v = queue.shift(); v; v = queue.shift()) {
    const context = await browser.newContext({ locale: "en-GB", timezoneId: "Europe/London", viewport: { width: 1280, height: 1000 }, userAgent: ua, acceptDownloads: false });
    await context.route("**/*", (r) => (["image", "media", "font"].includes(r.request().resourceType()) ? r.abort() : r.continue()));
    const seen = new Set<string>();
    context.on("request", (r) => seen.add(r.url()));
    try {
      const page = await context.newPage();
      const res = await page.goto(v.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForTimeout(9_000);
      const frames = [];
      for (const f of page.frames()) {
        const d = await f.evaluate(() => {
          const shown = (e: Element) => (e as HTMLElement).offsetParent !== null;
          const text = (document.body?.innerText ?? "").replace(/\s+/g, " ");
          const at = text.search(/party size|number of (guests|people)|how many|select (a )?date|covers|guests|email us|call us|to book/i);
          return {
            fields: [...document.querySelectorAll("input,select,textarea")].filter((e) => shown(e) && (e as HTMLInputElement).type !== "hidden").map((e) => `${(e as HTMLInputElement).type}:${(e as HTMLInputElement).name || e.id || (e as HTMLInputElement).placeholder || e.getAttribute("aria-label") || ""}`.slice(0, 40)).slice(0, 25),
            buttons: [...document.querySelectorAll("button,input[type=submit],a")].filter(shown).map((e) => ((e as HTMLElement).innerText || (e as HTMLInputElement).value || "").trim().replace(/\s+/g, " ")).filter((t) => /book|reserv|find|search|table|submit|continue|next/i.test(t) && t.length < 45).slice(0, 12),
            near: text.slice(Math.max(0, at - 120), at < 0 ? 300 : at + 260),
            length: text.length,
          };
        }).catch(() => null);
        if (d && (f === page.mainFrame() || d.fields.length || d.buttons.length)) frames.push({ host: host(f.url()), url: f.url().slice(0, 160), ...d });
      }
      const html = (await Promise.all(page.frames().map((f) => f.content().catch(() => "")))).join("\n");
      out.push({ ...v, status: res?.status(), at: page.url(), title: await page.title(), found: detectAllBookings([...seen, html].join("\n")), hosts: [...new Set([...seen].map(host))].filter((h) => /book|reserv|table|dojo|walkup|resos|zonal|collins|designmynight|seven|resdiary|eveve|quandoo|favourite|stampede|superb|eatapp|tock|guest|liveres|tripleseat|carbonara|access/i.test(h)), frames });
    } catch (e) {
      out.push({ ...v, error: (e as Error).message.split("\n")[0].slice(0, 120) });
    } finally {
      await context.close().catch(() => {});
    }
  }
}
await Promise.all(Array.from({ length: 10 }, worker));
await browser.close();
writeFileSync("booking-run/own-results.json", JSON.stringify(out, null, 1));
console.log(out.length);
