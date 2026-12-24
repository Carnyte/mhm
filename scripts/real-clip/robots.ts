// What a site's robots.txt says about a page, for browse.ts: the rules for any agent, and those a site has for Claude
// under any of its names. Either of them saying no is a no. Pure TypeScript.

interface Group {
  agents: string[];
  rules: { allow: boolean; path: string }[];
  delay: number;
}

const OURS = /claude|anthropic/i;

function groups(text: string): Group[] {
  const out: Group[] = [];
  let g: Group | undefined;
  let naming = false;
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const [, key, value] = [m[0], m[1].toLowerCase(), m[2]];
    if (key === 'user-agent') {
      if (!naming || !g) out.push((g = { agents: [], rules: [], delay: 0 }));
      g.agents.push(value);
      naming = true;
      continue;
    }
    naming = false;
    if (!g) continue;
    if ((key === 'allow' || key === 'disallow') && value) g.rules.push({ allow: key === 'allow', path: value });
    if (key === 'crawl-delay') g.delay = Number(value) || 0;
  }
  return out;
}

const matches = (rule: string, path: string) =>
  new RegExp(`^${rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')}`).test(path);

export function robotsAllow(text: string, url: string): { ok: boolean; why?: string; delay: number } {
  const u = new URL(url);
  const path = u.pathname + u.search;
  let delay = 0;
  for (const g of groups(text)) {
    const who = g.agents.find((a) => a === '*' || OURS.test(a));
    if (!who) continue;
    delay = Math.max(delay, g.delay);
    // The longest rule that fits decides; allow wins a tie.
    const [best] = g.rules.filter((r) => matches(r.path, path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
    if (best && !best.allow) return { ok: false, why: `${who}: Disallow ${best.path}`, delay };
  }
  // Some sites put it above their first group.
  const loose = text.match(/^\s*crawl-delay:\s*(\d+)/im);
  return { ok: true, delay: Math.max(delay, loose ? Number(loose[1]) : 0) };
}
