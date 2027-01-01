// Temporary: opens every booking link as a guest would on a phone and notes what shows. Types and submits nothing.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
const read = (f: string) => JSON.parse(readFileSync(f, "utf8")) as { slug: string; name: string; url: string }[];
const queue = [...read("booking-run/checked.json").map((x) => ({ ...x, set: "saved" })), ...read("booking-run/own-checked.json").map((x) => ({ ...x, set: "new" }))]
  .map((x) => ({ slug: x.slug, name: x.name, set: x.set, url: x.url.replace("includeJquery=false", "includeJquery=true") }));
mkdirSync("booking-run/shots", { recursive: true });
const out: unknown[] = [];
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-dev-shm-usage"] });
async function worker() {
  for (let v = queue.shift(); v; v = queue.shift()) {
    const context = await browser.newContext({ locale: "en-GB", timezoneId: "Europe/London", viewport: { width: 390, height: 844 }, acceptDownloads: false });
    try {
      const page = await context.newPage();
      const res = await page.goto(v.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForTimeout(10_000);
      const parts = await Promise.all(page.frames().map((f) => f.evaluate(() => (document.body?.innerText ?? "").replace(/\s+/g, " ").trim()).catch(() => "")));
      const text = parts.filter(Boolean).join(" || ");
      if (/dojo|walkup|resdiary|thefork/.test(v.url)) await page.screenshot({ path: `booking-run/shots/${v.slug}.jpg`, type: "jpeg", quality: 40 });
      out.push({ ...v, status: res?.status(), at: page.url().slice(0, 140), title: (await page.title()).slice(0, 80), length: text.length, text: text.slice(0, 260) });
    } catch (e) {
      out.push({ ...v, error: (e as Error).message.split("\n")[0].slice(0, 120) });
    } finally {
      await context.close().catch(() => {});
    }
  }
}
await Promise.all(Array.from({ length: 10 }, worker));
await browser.close();
writeFileSync("booking-run/open-results.json", JSON.stringify(out, null, 1));
