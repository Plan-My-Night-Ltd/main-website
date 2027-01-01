// Whether a website lets our bot open a page: its robots.txt, read the way the standard says
// (RFC 9309). Used by every script that opens venues' websites.

const BOT = "planmynightsbot";
export const BOT_AGENT = "PlanMyNightsBot/1.0 (+https://www.planmynights.co.uk)";
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 500_000;

type Rule = { allow: boolean; path: string };

/** The rules for us: our own section when a site has one, else the one for every bot. */
export function rulesFor(txt: string): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let naming = false; // several User-agent lines in a row share the rules below them
  for (const line of txt.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*)$/i.exec(line.replace(/#.*/, ""));
    if (!m) continue;
    const [key, value] = [m[1].toLowerCase(), m[2].trim()];
    if (key === "user-agent") {
      if (!naming) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(value.toLowerCase().split("/")[0]);
      naming = true;
    } else if (key === "allow" || key === "disallow") {
      naming = false;
      if (value) groups.at(-1)?.rules.push({ allow: key === "allow", path: value });
    }
  }
  const ours = groups.filter((g) => g.agents.includes(BOT));
  return (ours.length ? ours : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
}

const plain = (path: string) => { try { return decodeURI(path); } catch { return path; } };

function covers(rule: string, path: string): boolean {
  const end = rule.endsWith("$");
  const parts = plain(end ? rule.slice(0, -1) : rule).split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join(".*")}${end ? "$" : ""}`).test(path);
}

/** The longest rule that covers the page wins, and Allow wins a tie. No rule means yes. */
export function allowedBy(rules: Rule[], link: string): boolean {
  const u = new URL(link);
  const path = plain(u.pathname + u.search);
  const best = rules.filter((r) => covers(r.path, path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
  return best?.allow ?? true;
}

const sites = new Map<string, Promise<Rule[]>>();
const shut: Rule[] = [{ allow: false, path: "/" }];

async function read(origin: string): Promise<Rule[]> {
  try {
    const res = await fetch(`${origin}/robots.txt`, { headers: { "User-Agent": BOT_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) return rulesFor((await res.text()).slice(0, MAX_BYTES));
    return res.status >= 500 ? shut : []; // no file means no rules; a broken site is left alone
  } catch {
    return shut;
  }
}

/** Whether we may open this page. Each site's rules are read once a run. */
export async function mayOpen(link: string): Promise<boolean> {
  let origin: string;
  try { origin = new URL(link).origin; } catch { return false; }
  if (!/^https?:/.test(origin)) return true; // about:blank and the like
  if (!sites.has(origin)) sites.set(origin, read(origin));
  return allowedBy(await sites.get(origin)!, link);
}
