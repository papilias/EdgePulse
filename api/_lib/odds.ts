/* eslint-disable @typescript-eslint/no-explicit-any */
export interface OddsEvent {
  sportKey: string;
  homeNorm: string;
  awayNorm: string;
  bestHome?: number;
  bestHomeBook?: string;
  bestDraw?: number;
  bestAway?: number;
  bestAwayBook?: string;
  totalLine?: number;
  bestOver?: number;
  bestUnder?: number;
  bookCount: number;
  updatedAt: string;
}

const NOISE = /\b(fc|cf|ac|as|sc|cd|ud|fk|sk|bc|afc|united|city|town|club|athletic|real|sporting|w|women)\b/gi;

function normalize(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(NOISE, " ")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

function namesMatch(a: string, b: string): boolean {
  if (a.length < 3 || b.length < 3) return false;
  return a === b || a.includes(b) || b.includes(a);
}

export async function fetchUpcomingOdds(): Promise<{ events: OddsEvent[]; diagnostic: any | null }> {
  const apiKey = process.env.ODDS_API_KEY;
  if (!apiKey) return { events: [], diagnostic: null };
  const t0 = Date.now();
  try {
    const url = `https://api.the-odds-api.com/v4/sports/upcoming/odds/?apiKey=${encodeURIComponent(apiKey)}&regions=eu&markets=h2h,totals&oddsFormat=decimal`;
    const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
    const ms = Date.now() - t0;
    if (!res.ok) return { events: [], diagnostic: { name: "The Odds API", status: "warn", count: 0, ms, detail: `HTTP ${res.status}` } };
    const data = (await res.json()) as any[];
    if (!Array.isArray(data)) return { events: [], diagnostic: { name: "The Odds API", status: "warn", count: 0, ms, detail: "Invalid payload" } };
    const nowIso = new Date().toISOString();
    const events: OddsEvent[] = [];

    for (const ev of data) {
      const homeRaw = ev.home_team ?? "";
      const awayRaw = ev.away_team ?? "";
      if (!homeRaw || !awayRaw) continue;
      let bestHome: number | undefined, bestDraw: number | undefined, bestAway: number | undefined;
      let bestHomeBook: string | undefined, bestAwayBook: string | undefined;
      let totalLine: number | undefined, bestOver: number | undefined, bestUnder: number | undefined;
      const bms = Array.isArray(ev.bookmakers) ? ev.bookmakers : [];

      for (const bm of bms) {
        const title = bm.title;
        for (const mkt of bm.markets ?? []) {
          if (mkt.key === "h2h") {
            for (const o of mkt.outcomes ?? []) {
              const p = Number(o.price);
              if (!Number.isFinite(p)) continue;
              if (o.name === homeRaw && (!bestHome || p > bestHome)) { bestHome = p; bestHomeBook = title; }
              else if (o.name === awayRaw && (!bestAway || p > bestAway)) { bestAway = p; bestAwayBook = title; }
              else if (o.name === "Draw" && (!bestDraw || p > bestDraw)) bestDraw = p;
            }
          } else if (mkt.key === "totals") {
            for (const o of mkt.outcomes ?? []) {
              const p = Number(o.price);
              const pt = typeof o.point === "number" ? o.point : undefined;
              if (!totalLine && pt !== undefined) totalLine = pt;
              if (pt !== undefined && totalLine !== undefined && Math.abs(pt - totalLine) < 0.01) {
                if (o.name === "Over" && (!bestOver || p > bestOver)) bestOver = p;
                else if (o.name === "Under" && (!bestUnder || p > bestUnder)) bestUnder = p;
              }
            }
          }
        }
      }

      events.push({
        sportKey: ev.sport_key ?? "",
        homeNorm: normalize(homeRaw),
        awayNorm: normalize(awayRaw),
        bestHome, bestHomeBook, bestDraw, bestAway, bestAwayBook,
        totalLine, bestOver, bestUnder,
        bookCount: bms.length,
        updatedAt: nowIso
      });
    }
    return { events, diagnostic: { name: "The Odds API", status: events.length > 0 ? "ok" : "warn", count: events.length, ms, detail: `${events.length} odds events` } };
  } catch (err) {
    console.error("Odds API error:", err);
    return { events: [], diagnostic: { name: "The Odds API", status: "err", count: 0, ms: Date.now() - t0, detail: "Upstream unavailable" } };
  }
}

export function matchOdds(m: any, p: any, events: OddsEvent[]) {
  if (events.length === 0) return null;
  const hNorm = normalize(m.home.name);
  const aNorm = normalize(m.away.name);
  const hit = events.find((e) => namesMatch(e.homeNorm, hNorm) && namesMatch(e.awayNorm, aNorm));
  if (!hit) return null;

  let bestValuePct: number | undefined;
  let bestValueSide: string | undefined;
  // NEVER compare pre-match model probabilities against in-play / finished odds!
  if (m.status === "upcoming") {
    const check = (side: string, prob: number, odd?: number) => {
      if (!odd || odd <= 1.01 || odd > 25 || prob <= 0.01) return;
      const ev = Math.round((prob * odd - 1) * 1000) / 10;
      if (ev < -90 || ev > 45) return; // Sanity guard against stale/outlier lines
      if (bestValuePct === undefined || ev > bestValuePct) {
        bestValuePct = ev;
        bestValueSide = side;
      }
    };

    check("1", p.homeProb, hit.bestHome);
    if (m.sport === "football") check("X", p.drawProb, hit.bestDraw);
    check("2", p.awayProb, hit.bestAway);
  }

  const r2 = (v?: number) => (v !== undefined ? Math.round(v * 100) / 100 : undefined);
  return {
    homeOdd: r2(hit.bestHome),
    drawOdd: r2(hit.bestDraw),
    awayOdd: r2(hit.bestAway),
    bestHomeBook: hit.bestHomeBook,
    bestAwayBook: hit.bestAwayBook,
    totalLine: hit.totalLine,
    overOdd: r2(hit.bestOver),
    underOdd: r2(hit.bestUnder),
    bookmakerCount: hit.bookCount,
    bestValuePct,
    bestValueSide,
    updatedAt: hit.updatedAt
  };
}
