import { writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
const d = (id: string, k = "create_booking") => `https://web.dojo.app/${k}/vendor/${id}_restaurant`;
const list = { "Atlas (worked at 17:30)": d("di5ondrV5kJyDMC8P_crdOxmt1NwCVVh1WH8Pmy6f-c"), "Bobbin (worked at 17:30)": d("cjSBpogVJtdQ0cHLdGKskIn9g2LpoPeRukP65Ga-YUc"), Hanbury: d("BTe8RZvAgNoCkIsnGnGBjepsGkDUPmc1tdRrGr0qhgw"), "The Axe": d("0xXoI3GwYrnaSajl_DoI1aQEBc3wG6DuJI8I8HpYCzI"), "Bone Daddies": d("mC_K6GPPIjevSb7YHzwfE0XOrfLr-V1-YSgH2RkrA2s") };
const browser = await chromium.launch({ channel: "chrome" }); const out: unknown[] = [];
const bot = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version().split(".")[0]}.0.0.0 Safari/537.36 PlanMyNightsBot/1.0 (+https://www.planmynights.co.uk)`;
for (const [how, opts] of [["plain", {}], ["named bot", { userAgent: bot, viewport: { width: 1280, height: 1000 } }]] as const)
  for (const [n, u] of Object.entries(list)) {
    const c = await browser.newContext({ locale: "en-GB", timezoneId: "Europe/London", ...opts }); const p = await c.newPage(); const api: string[] = [];
    p.on("response", (r) => { if (/graphql/.test(r.url())) api.push(String(r.status())); });
    try { await p.goto(u, { timeout: 30000 }); await p.waitForTimeout(8000); out.push({ how, n, api, text: (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 110) }); } catch (e) { out.push({ how, n, error: (e as Error).message.slice(0, 100) }); }
    await c.close();
  }
await browser.close(); writeFileSync("booking-run/why.json", JSON.stringify(out, null, 1));
