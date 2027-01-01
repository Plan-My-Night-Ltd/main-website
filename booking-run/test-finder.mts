import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { findBooking } from "../scripts/lib/booking-finder.mts";
const b = await chromium.launch({ channel: "chrome" }); const out: unknown[] = [];
const t = (name: string, area: string, address: string, website: string) => findBooking(b, { id: "x", slug: "x", name, type: "restaurant", area, address, website });
out.push(["Real Greek (should be unclear)", await t("The Real Greek", "Covent Garden", "60-62 Long Acre, WC2E 9JE", "https://www.therealgreek.com/book-a-table/")]);
out.push(["Franco Manca (should be found)", await t("Franco Manca", "Covent Garden", "39 Maiden Lane", "https://www.francomanca.co.uk/restaurants/covent-garden/")]);
out.push(["Jamavar (should be found)", await t("Jamavar", "Mayfair", "8 Mount Street", "https://www.jamavarrestaurants.com/")]);
await b.close(); writeFileSync("booking-run/test-finder.json", JSON.stringify(out, null, 1));
