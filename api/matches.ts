/* eslint-disable @typescript-eslint/no-explicit-any */
import { ensureTables, getSql } from "./_lib/db.js";
import { fetchUpcomingOdds, matchOdds } from "./_lib/odds.js";
import { computePrediction } from "./_lib/predict.js";

const PALETTE = ["#059669", "#0284c7", "#dc2626", "#7c3aed", "#d97706", "#0d9488", "#2563eb", "#be123c", "#4f46e5", "#ea580c"];
const FLAGS: Record<string, string> = {
  Greece: "🇬🇷", England: "🏴", Spain: "🇪🇸", Italy: "🇮🇹", Germany: "🇩🇪", France: "🇫🇷",
  Portugal: "🇵🇹", Netherlands: "🇳🇱", Turkey: "🇹🇷", Belgium: "🇧🇪", Scotland: "🏴",
  Poland: "🇵🇱", Brazil: "🇧🇷", Argentina: "🇦🇷", Mexico: "🇲🇽", USA: "🇺🇸",
  Australia: "🇦🇺", "Saudi-Arabia": "🇸🇦", "Saudi Arabia": "🇸🇦", Europe: "🇪🇺", World: "🌐"
};

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const colorFor = (name: string) => PALETTE[hash(name) % PALETTE.length];
function abbr(name: string): string {
  const clean = name.replace(/\b(FC|CF|AC|AS|SC|CD|UD|FK|SK|AKTOR|BC|United|City|Town|Club)\b/gi, "").trim() || name;
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}${parts[2]?.[0] ?? ""}`.toUpperCase().slice(0, 3);
  return clean.slice(0, 3).toUpperCase();
}

const athensDateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Athens", year: "numeric", month: "2-digit", day: "2-digit" });
const athensTimeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Athens", hour: "2-digit", minute: "2-digit", hour12: false });

function toAthensDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : athensDateFmt.format(d);
}
function toAthensTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : athensTimeFmt.format(d);
}

const FB_PRIORITY: Record<string, number> = {
  "UEFA Champions League": 1, "Premier League": 2, "La Liga": 3, "Serie A": 4,
  "Bundesliga": 5, "Ligue 1": 6, "Super League 1": 7, "Super League Greece": 7,
  "UEFA Europa League": 8, "UEFA Europa Conference League": 9, "Eredivisie": 10,
  "Primeira Liga": 11, "Süper Lig": 12
};

function defaultFootballTeam(name: string, strength = 74) {
  return {
    name, shortName: abbr(name), color: colorFor(name), strength,
    form: [] as string[], pointsPerGame: 1.35, goalsForAvg: 1.35, goalsAgainstAvg: 1.3,
    xgForAvg: 1.35, xgAgainstAvg: 1.3, shotsAvg: 0, sotAvg: 0, cornersForAvg: 0, cornersAgainstAvg: 0,
    yellowAvg: 0, redAvg: 0, foulsAvg: 0, possessionAvg: 0, over25Pct: 50, bttsPct: 50, cleanSheetPct: 25, last5: []
  };
}

function defaultFootballRef(name: string, country: string) {
  return {
    name, country, role: "Main Referee", gamesOfficiated: 0, foulsPerGame: 23.5, homeWinPct: 45,
    strictness: 50, isEstimated: name.includes("TBA"), statsEstimated: true, recentGames: [],
    yellowPerGame: 4.5, redPerGame: 0.18, penaltiesPerGame: 0.26, leagueAvgYellow: 4.5,
    drawPct: 26, awayWinPct: 29, over25Pct: 50, bttsPct: 52
  };
}

function defaultBasketballRef(name: string, country: string, sport: string) {
  const avg = sport === "nba" ? 39.5 : 41.2;
  return {
    name, country, role: "Crew Chief", gamesOfficiated: 0, foulsPerGame: avg, homeWinPct: 56,
    strictness: 50, isEstimated: name.includes("TBA"), statsEstimated: true, recentGames: [],
    ftPerGame: sport === "nba" ? 44.5 : 38, techPerGame: 0.6, totalPointsImpact: 0, overPct: 50, leagueAvgFouls: avg
  };
}

async function fetchJsonSafe(url: string, headers?: Record<string, string>) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(9000) });
    if (!res.ok) return null;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function inferTier(leagueName: string): string {
  const n = (leagueName ?? "").toLowerCase();
  if (n.includes("champions league") && !n.includes("women")) return "UCL";
  if (n.includes("europa league")) return "UEL";
  if (n.includes("conference league")) return "UECL";
  if (n.includes("women") || n.includes("femin") || n.includes("femen")) return "Women";
  if (/\b(u17|u18|u19|u20|u21|u22|u23|primavera|youth|reserve|reserves)\b/.test(n) || /\bii\b/.test(n)) return "Youth";
  if (n.includes("friendly") || n.includes("friendlies")) return "Friendly";
  if (/\b(cup|copa|taça|taca|coupe|pokal|coppa|trophy|shield)\b/.test(n)) return "Cup";
  if (/\b(non league|highland|lowland|regional|isthmian|southern|northern|national league|oberliga|amateur)\b/.test(n)) return "Non-League";
  if (/\b(league four|div 4|division 4|4\.|league two)\b/.test(n)) return "Div 4";
  if (/\b(league one|div 3|division 3|3\.|serie c|3\. liga|tercera)\b/.test(n)) return "Div 3";
  if (/\b(championship|division 2|div 2|2\. division|2\. bundesliga|2\. liga|botola 2|liga 2|ligue 2|serie b|la liga 2|segunda|divisie|eerste|super league 2|first division|challenger|pro league b)\b/.test(n)) return "Div 2";
  return "Div 1";
}

function getFlag(country: string): string {
  if (!country) return "🌐";
  return FLAGS[country] ?? FLAGS[country.replace(/-/g, " ")] ?? "🌐";
}

async function fetchApiFootball(dateStr: string, apiKey: string, sql: ReturnType<typeof getSql>) {
  const t0 = Date.now();
  const headers = { "x-apisports-key": apiKey };
  const doc = await fetchJsonSafe(`https://v3.football.api-sports.io/fixtures?date=${dateStr}&timezone=Europe/Athens`, headers);
  const ms = Date.now() - t0;
  const resp: any[] = Array.isArray(doc?.response) ? doc.response : [];
  // Sort by league priority FIRST so top leagues (UCL, EPL, La Liga, Serie A, Bundesliga, Ligue 1, Greece, etc.)
  // ALWAYS receive real Last-5 stats before any lower-division or friendly fixture consumes fetch caps!
  resp.sort((a, b) => (FB_PRIORITY[a?.league?.name] ?? 50) - (FB_PRIORITY[b?.league?.name] ?? 50));
  const matches: any[] = [];
  let teamFetches = 0;
  let espnScheduleUsed = 0;
  const maxEspnSchedule = 120;
  let sdbFetches = 0;
  const maxSdbFetches = 24;

  // 1. Preload ALL cached football teams + AI-resolved team aliases from Neon DB (free, instant)
  const cachedByName = new Map<string, any>();
  const aliasMap = new Map<string, string>();
  if (sql) {
    try {
      const [rows, aliasRows] = await Promise.all([
        sql`SELECT "TeamName", "PayloadJson" FROM team_stats_cache WHERE "Sport" = 'football' AND "UpdatedAt" > now() - interval '7 days'`,
        sql`SELECT "RawName", "CanonicalName" FROM team_aliases WHERE "CanonicalName" <> ''`
      ]);
      for (const a of aliasRows) aliasMap.set(String(a.RawName).toLowerCase(), String(a.CanonicalName));
      for (const r of rows) {
        try {
          const dto = JSON.parse(String(r.PayloadJson));
          const key = String(r.TeamName ?? "").toLowerCase();
          if (dto && Array.isArray(dto.last5) && dto.last5.length > 0 && !cachedByName.has(key)) {
            cachedByName.set(key, dto);
          }
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }

  // 2. Preload free ESPN scoreboard once to map teamName -> espnTeamId (zero API-Football quota!)
  const espnIdByName = new Map<string, string>();
  const ymd = dateStr.replace(/-/g, "");
  const espnDoc = await fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${ymd}&limit=500`);
  for (const ev of espnDoc?.events ?? []) {
    for (const ce of ev?.competitions?.[0]?.competitors ?? []) {
      const tid = ce?.team?.id ? String(ce.team.id) : "";
      const dn = ce?.team?.displayName ? String(ce.team.displayName).toLowerCase() : "";
      const sn = ce?.team?.shortDisplayName ? String(ce.team.shortDisplayName).toLowerCase() : "";
      if (tid && dn && !espnIdByName.has(dn)) espnIdByName.set(dn, tid);
      if (tid && sn && !espnIdByName.has(sn)) espnIdByName.set(sn, tid);
    }
  }

  const findEspnId = (name: string): string | null => {
    const low = name.toLowerCase();
    if (espnIdByName.has(low)) return espnIdByName.get(low)!;
    const norm = low.replace(/\b(fc|afc|sc|cf|saudi)\b/g, "").replace(/\s+/g, " ").trim();
    if (espnIdByName.has(norm)) return espnIdByName.get(norm)!;
    if (norm.length >= 4) {
      for (const [k, v] of espnIdByName.entries()) {
        if (k.includes(norm) || (k.length >= 5 && norm.includes(k))) return v;
      }
    }
    return null;
  };

  async function resolveTeam(teamId: number, teamName: string, leaguePriority = 50) {
    const pre = cachedByName.get(teamName.toLowerCase());
    if (pre) return pre;

    const searchName = aliasMap.get(teamName.toLowerCase()) ?? teamName;
    const key = `fb-team-${teamId}`;
    const espnId = findEspnId(searchName) ?? findEspnId(teamName);
    if (espnId && espnScheduleUsed < maxEspnSchedule) {
      espnScheduleUsed++;
      const sch = await fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${encodeURIComponent(espnId)}/schedule`);
      const finished: { date: string; opp: string; isH: boolean; gf: number; ga: number }[] = [];
      for (const se of sch?.events ?? []) {
        const sc = se?.competitions?.[0];
        if (sc?.status?.type?.state !== "post") continue;
        const d = toAthensDate(se?.date);
        if (!d || d >= dateStr) continue;
        const comps: any[] = sc?.competitors ?? [];
        const my = comps.find((c) => String(c?.team?.id) === espnId);
        const opp = comps.find((c) => String(c?.team?.id) !== espnId);
        if (!my || !opp) continue;
        const readSc = (c: any) => {
          const s = c?.score;
          if (typeof s === "number") return s;
          if (typeof s === "string" && /^\d+$/.test(s)) return Number(s);
          if (typeof s?.value === "number") return Math.round(s.value);
          return null;
        };
        const gf = readSc(my), ga = readSc(opp);
        if (gf === null || ga === null) continue;
        finished.push({ date: d, opp: opp?.team?.displayName ?? "Opponent", isH: my.homeAway === "home", gf, ga });
      }
      const l5g = finished.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
      if (l5g.length > 0) {
        let gfSum = 0, gaSum = 0, pts = 0, o25 = 0, btts = 0, cs = 0;
        const form: string[] = [];
        const last5 = l5g.map((g) => {
          const res = g.gf > g.ga ? "W" : g.gf === g.ga ? "D" : "L";
          form.push(res);
          pts += res === "W" ? 3 : res === "D" ? 1 : 0;
          gfSum += g.gf; gaSum += g.ga;
          if (g.gf + g.ga >= 3) o25++;
          if (g.gf > 0 && g.ga > 0) btts++;
          if (g.ga === 0) cs++;
          return { date: g.date, opponent: g.opp, venue: g.isH ? "H" : "A", gf: g.gf, ga: g.ga, score: `${g.gf}-${g.ga}`, result: res };
        });
        const cnt = Math.max(1, last5.length);
        const ppg = Math.round((pts / cnt) * 100) / 100;
        const gfAvg = Math.round((gfSum / cnt) * 100) / 100;
        const gaAvg = Math.round((gaSum / cnt) * 100) / 100;
        const built = {
          ...defaultFootballTeam(teamName, Math.max(55, Math.min(95, Math.round(66 + (ppg / 3) * 20 + (gfAvg - gaAvg) * 3.5)))),
          form, pointsPerGame: ppg, goalsForAvg: gfAvg, goalsAgainstAvg: gaAvg, xgForAvg: gfAvg, xgAgainstAvg: gaAvg,
          over25Pct: Math.round((o25 / cnt) * 100), bttsPct: Math.round((btts / cnt) * 100), cleanSheetPct: Math.round((cs / cnt) * 100), last5
        };
        cachedByName.set(teamName.toLowerCase(), built);
        if (sql) {
          try {
            await sql`INSERT INTO team_stats_cache ("Key","Sport","TeamName","Season","PayloadJson","UpdatedAt")
              VALUES (${key}, 'football', ${teamName}, ${dateStr.slice(0, 4)}, ${JSON.stringify(built)}, now())
              ON CONFLICT ("Key") DO UPDATE SET "PayloadJson" = EXCLUDED."PayloadJson", "UpdatedAt" = now()`;
          } catch { /* ignore */ }
        }
        return built;
      }
    }

    if (sql && teamId > 0) {
      try {
        const rows = await sql`SELECT "PayloadJson", "UpdatedAt" FROM team_stats_cache WHERE "Key" = ${key} LIMIT 1`;
        if (rows.length > 0 && Date.now() - new Date(rows[0].UpdatedAt).getTime() < 24 * 3600_000) {
          return JSON.parse(rows[0].PayloadJson);
        }
      } catch { /* ignore cache read error */ }
    }
    if (teamId > 0 && teamFetches < 6 && leaguePriority <= 15) {
      teamFetches++;
      const tDoc = await fetchJsonSafe(`https://v3.football.api-sports.io/fixtures?team=${teamId}&last=5&status=FT`, headers);
      const tResp: any[] = Array.isArray(tDoc?.response) ? tDoc.response : [];
      if (tResp.length > 0) {
        let gfSum = 0, gaSum = 0, pts = 0, o25 = 0, btts = 0, cs = 0;
        const form: string[] = [];
        const last5 = tResp.map((ri) => {
          const isH = ri.teams?.home?.id === teamId;
          const opp = (isH ? ri.teams?.away?.name : ri.teams?.home?.name) ?? "Opponent";
          const hg = Number(ri.goals?.home ?? 0), ag = Number(ri.goals?.away ?? 0);
          const gf = isH ? hg : ag, ga = isH ? ag : hg;
          const res = gf > ga ? "W" : gf === ga ? "D" : "L";
          form.push(res);
          pts += res === "W" ? 3 : res === "D" ? 1 : 0;
          gfSum += gf; gaSum += ga;
          if (gf + ga >= 3) o25++;
          if (gf > 0 && ga > 0) btts++;
          if (ga === 0) cs++;
          return { date: String(ri.fixture?.date ?? dateStr).slice(0, 10), opponent: opp, venue: isH ? "H" : "A", gf, ga, score: `${gf}-${ga}`, result: res };
        });
        const cnt = Math.max(1, last5.length);
        const ppg = Math.round((pts / cnt) * 100) / 100;
        const gfAvg = Math.round((gfSum / cnt) * 100) / 100;
        const gaAvg = Math.round((gaSum / cnt) * 100) / 100;
        const built = {
          ...defaultFootballTeam(teamName, Math.max(55, Math.min(95, Math.round(66 + (ppg / 3) * 20 + (gfAvg - gaAvg) * 3.5)))),
          form, pointsPerGame: ppg, goalsForAvg: gfAvg, goalsAgainstAvg: gaAvg,
          xgForAvg: gfAvg, xgAgainstAvg: gaAvg,
          over25Pct: Math.round((o25 / cnt) * 100), bttsPct: Math.round((btts / cnt) * 100), cleanSheetPct: Math.round((cs / cnt) * 100), last5
        };
        if (sql) {
          try {
            await sql`INSERT INTO team_stats_cache ("Key", "Sport", "TeamName", "Season", "PayloadJson", "UpdatedAt")
              VALUES (${key}, 'football', ${teamName}, ${dateStr.slice(0, 4)}, ${JSON.stringify(built)}, now())
              ON CONFLICT ("Key") DO UPDATE SET "PayloadJson" = EXCLUDED."PayloadJson", "UpdatedAt" = now()`;
          } catch { /* ignore */ }
        }
        return built;
      }
    }
    // Free fallback: TheSportsDB (covers Saudi Pro League, South America, etc. — 0 API-Football quota)
    if (sdbFetches < maxSdbFetches) {
      sdbFetches++;
      const cleanName = teamName.replace(/\b(Saudi|FC|AFC|SC|CF|Jeddah)\b/gi, "").replace(/\s+/g, " ").trim() || teamName;
      const sDoc = await fetchJsonSafe(`https://www.thesportsdb.com/api/v1/json/3/searchteams.php?t=${encodeURIComponent(cleanName)}`);
      const sdbId = sDoc?.teams?.[0]?.idTeam ? String(sDoc.teams[0].idTeam) : "";
      if (sdbId) {
        const eDoc = await fetchJsonSafe(`https://www.thesportsdb.com/api/v1/json/3/eventslast.php?id=${encodeURIComponent(sdbId)}`);
        const evs: any[] = Array.isArray(eDoc?.results) ? eDoc.results.slice(0, 5) : [];
        if (evs.length > 0) {
          let gfSum = 0, gaSum = 0, pts = 0, o25 = 0, btts = 0, cs = 0;
          const form: string[] = [];
          const last5: any[] = [];
          for (const ev of evs) {
            const hg = Number(ev.intHomeScore), ag = Number(ev.intAwayScore);
            if (!Number.isFinite(hg) || !Number.isFinite(ag)) continue;
            const hName = String(ev.strHomeTeam ?? ""), aName = String(ev.strAwayTeam ?? "");
            const isH = hName.toLowerCase().includes(cleanName.toLowerCase()) || cleanName.toLowerCase().includes(hName.toLowerCase());
            const gf = isH ? hg : ag, ga = isH ? ag : hg;
            const res = gf > ga ? "W" : gf === ga ? "D" : "L";
            form.push(res);
            pts += res === "W" ? 3 : res === "D" ? 1 : 0;
            gfSum += gf; gaSum += ga;
            if (gf + ga >= 3) o25++;
            if (gf > 0 && ga > 0) btts++;
            if (ga === 0) cs++;
            last5.push({ date: String(ev.dateEvent ?? dateStr).slice(0, 10), opponent: isH ? aName : hName, venue: isH ? "H" : "A", gf, ga, score: `${gf}-${ga}`, result: res });
          }
          if (last5.length > 0) {
            const cnt = last5.length;
            const ppg = Math.round((pts / cnt) * 100) / 100;
            const gfAvg = Math.round((gfSum / cnt) * 100) / 100;
            const gaAvg = Math.round((gaSum / cnt) * 100) / 100;
            const built = {
              ...defaultFootballTeam(teamName, Math.max(55, Math.min(95, Math.round(66 + (ppg / 3) * 20 + (gfAvg - gaAvg) * 3.5)))),
              form, pointsPerGame: ppg, goalsForAvg: gfAvg, goalsAgainstAvg: gaAvg, xgForAvg: gfAvg, xgAgainstAvg: gaAvg,
              over25Pct: Math.round((o25 / cnt) * 100), bttsPct: Math.round((btts / cnt) * 100), cleanSheetPct: Math.round((cs / cnt) * 100), last5
            };
            cachedByName.set(teamName.toLowerCase(), built);
            if (sql) {
              try {
                await sql`INSERT INTO team_stats_cache ("Key","Sport","TeamName","Season","PayloadJson","UpdatedAt")
                  VALUES (${key}, 'football', ${teamName}, ${dateStr.slice(0, 4)}, ${JSON.stringify(built)}, now())
                  ON CONFLICT ("Key") DO UPDATE SET "PayloadJson" = EXCLUDED."PayloadJson", "UpdatedAt" = now()`;
              } catch { /* ignore */ }
            }
            return built;
          }
        }
      }
    }

    // Queue unmatched top-league teams so the nightly Gemini AI alias resolver heals them permanently
    if (sql && leaguePriority <= 15 && teamName.length >= 3) {
      try {
        await sql`INSERT INTO team_aliases ("RawName","CanonicalName","Source","UpdatedAt")
          VALUES (${teamName}, '', 'unmatched', now())
          ON CONFLICT ("RawName") DO NOTHING`;
      } catch { /* ignore */ }
    }
    return defaultFootballTeam(teamName);
  }

  for (const item of resp) {
    const fix = item.fixture ?? {};
    const league = item.league ?? {};
    const teams = item.teams ?? {};
    const stShort = String(fix.status?.short ?? "NS");
    const status = ["FT", "AET", "PEN", "AWD", "WO"].includes(stShort) ? "finished"
      : ["1H", "2H", "HT", "ET", "BT", "P", "LIVE", "INT"].includes(stShort) ? "live" : "upcoming";
    const minute = status === "live" ? (stShort === "HT" ? "HT" : fix.status?.elapsed ? `${fix.status.elapsed}'` : "LIVE") : null;
    const rawHg = item.goals?.home;
    const rawAg = item.goals?.away;
    const hasScore = rawHg !== null && rawHg !== undefined && rawAg !== null && rawAg !== undefined;
    const score = status !== "upcoming" && hasScore ? { home: Number(rawHg), away: Number(rawAg) } : null;
    const country = league.country ?? "World";
    const homeName = teams.home?.name ?? "Home";
    const awayName = teams.away?.name ?? "Away";
    const refName = typeof fix.referee === "string" && fix.referee.trim() ? fix.referee.trim() : "Referee TBA";

    const leagueName = league.name ?? "Football";
    const leaguePrio = FB_PRIORITY[leagueName] ?? 50;
    const cleanCountry = String(country).replace(/-/g, " ");
    matches.push({
      id: `apifb-${fix.id}`, sport: "football", league: leagueName,
      leagueSlug: `apifb.${league.id ?? 0}`, country: cleanCountry, flag: getFlag(country), tier: inferTier(leagueName),
      date: dateStr, time: toAthensTime(fix.date), status, minute, score,
      venue: fix.venue?.name ?? `${homeName} Stadium`,
      home: { ...(await resolveTeam(Number(teams.home?.id ?? 0), homeName, leaguePrio)), logoUrl: teams.home?.logo ?? undefined },
      away: { ...(await resolveTeam(Number(teams.away?.id ?? 0), awayName, leaguePrio)), logoUrl: teams.away?.logo ?? undefined },
      referee: defaultFootballRef(refName, country),
      h2h: [],
      origin: { mode: "LIVE", fixtureSource: "API-Football v3", statsSource: "Real Last-5 (Neon cached)", refereeSource: refName.includes("TBA") ? "Referee TBA" : "API-Football v3" }
    });
  }
  return { matches, diagnostic: { name: "API-Football v3", status: matches.length > 0 ? "ok" : "warn", count: matches.length, ms, detail: `${matches.length} matches` } };
}

async function fetchEspnNba(dateStr: string) {
  const t0 = Date.now();
  const base = new Date(`${dateStr}T12:00:00Z`);
  const prev = new Date(base.getTime() - 86400_000);
  const ymd = dateStr.replace(/-/g, "");
  const prevYmd = prev.toISOString().slice(0, 10).replace(/-/g, "");

  const [dPrev, dCur] = await Promise.all([
    fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${prevYmd}`),
    fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${ymd}`)
  ]);
  const ms = Date.now() - t0;
  const raw = [...(dPrev?.events ?? []), ...(dCur?.events ?? [])];
  const seen = new Set<string>();
  const matches: any[] = [];

  const parseRec = (el: any, split: string) => {
    let tot = 0.5, sp = 0.5, sum = "";
    for (const r of el?.records ?? []) {
      const m = String(r.summary ?? "").match(/^(\d+)-(\d+)$/);
      if (!m) continue;
      const w = Number(m[1]), l = Number(m[2]);
      if (w + l === 0) continue;
      if (r.type === "total") { tot = w / (w + l); sum = r.summary; }
      else if (r.type === split) sp = w / (w + l);
    }
    return { eff: tot * 0.65 + sp * 0.35, sum };
  };

  for (const ev of raw) {
    if (toAthensDate(ev.date) !== dateStr) continue;
    if (ev.id && seen.has(ev.id)) continue;
    seen.add(ev.id);
    const comp = ev.competitions?.[0];
    if (!comp?.competitors?.length) continue;
    const hEl = comp.competitors.find((c: any) => c.homeAway === "home") ?? comp.competitors[0];
    const aEl = comp.competitors.find((c: any) => c.homeAway === "away") ?? comp.competitors[1];
    const stState = ev.status?.type?.state ?? "pre";
    const status = stState === "in" ? "live" : stState === "post" ? "finished" : "upcoming";
    const hRec = parseRec(hEl, "home"), aRec = parseRec(aEl, "road");
    const mkTeam = (name: string, eff: number) => {
      const ortg = Math.round((107 + eff * 14) * 10) / 10;
      const drtg = Math.round((120.5 - eff * 14) * 10) / 10;
      const wc = Math.max(0, Math.min(5, Math.round(eff * 5)));
      return {
        name, shortName: abbr(name), color: colorFor(name), strength: Math.max(65, Math.min(96, Math.round(66 + eff * 30))),
        form: Array.from({ length: 5 }, (_, i) => (i < wc ? "W" : "L")),
        foulsAvg: 19.5, ppg: Math.round(ortg * 0.995 * 10) / 10, oppPpg: Math.round(drtg * 0.995 * 10) / 10,
        ortg, drtg, netRtg: Math.round((ortg - drtg) * 10) / 10, pace: 99.5, restDays: 2, isB2B: false, overRatePct: 50, last5: []
      };
    };

    matches.push({
      id: `espn-nba-${ev.id}`, sport: "nba", league: "NBA", leagueSlug: "nba",
      country: "USA", flag: "🇺🇸", tier: "NBA", date: dateStr, time: toAthensTime(ev.date),
      status, minute: status === "live" ? (ev.status?.displayClock || "LIVE") : null,
      score: status !== "upcoming" ? { home: Number(hEl.score ?? 0), away: Number(aEl.score ?? 0) } : null,
      venue: comp.venue?.fullName ?? `${hEl.team?.displayName} Arena`,
      home: { ...mkTeam(hEl.team?.displayName ?? "Home", hRec.eff), logoUrl: hEl.team?.logo ?? undefined },
      away: { ...mkTeam(aEl.team?.displayName ?? "Away", aRec.eff), logoUrl: aEl.team?.logo ?? undefined },
      referee: defaultBasketballRef("NBA Crew TBA", "USA", "nba"),
      h2h: [],
      origin: { mode: "LIVE", fixtureSource: "ESPN NBA", statsSource: `Real Records (${hRec.sum} vs ${aRec.sum})`, refereeSource: "Crew TBA" }
    });
  }
  return { matches, diagnostic: { name: "ESPN NBA", status: matches.length > 0 ? "ok" : "warn", count: matches.length, ms, detail: `${matches.length} matches` } };
}

async function fetchEuroLeague(dateStr: string) {
  const t0 = Date.now();
  const season = process.env.EUROLEAGUE_SEASON || "E2026";
  const doc = await fetchJsonSafe(`https://api-live.euroleague.net/v2/competitions/E/seasons/${season}/games?Limit=400`);
  const ms = Date.now() - t0;
  const data: any[] = Array.isArray(doc?.data) ? doc.data : [];
  const playedBefore = data
    .filter((g) => g.played && g.local?.score > 0 && g.road?.score > 0 && String(g.date) < dateStr)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const buildTeam = (name: string) => {
    const games = playedBefore.filter((g) => g.local?.club?.name === name || g.road?.club?.name === name);
    if (games.length === 0) {
      return { name, shortName: abbr(name), color: colorFor(name), strength: 80, form: [] as string[], foulsAvg: 20.5, ppg: 80, oppPpg: 80, ortg: 112.7, drtg: 112.7, netRtg: 0, pace: 71, restDays: 3, isB2B: false, overRatePct: 50, last5: [] };
    }
    let wins = 0, pf = 0, pa = 0;
    for (const g of games) {
      const isH = g.local?.club?.name === name;
      const my = isH ? g.local.score : g.road.score, op = isH ? g.road.score : g.local.score;
      if (my > op) wins++;
      pf += my; pa += op;
    }
    const l5 = games.slice(0, 5);
    const winPct = wins / games.length;
    const netDiff = (pf - pa) / games.length;
    const ppg = Math.round((l5.reduce((s, g) => s + (g.local?.club?.name === name ? g.local.score : g.road.score), 0) / l5.length) * 10) / 10;
    const oppPpg = Math.round((l5.reduce((s, g) => s + (g.local?.club?.name === name ? g.road.score : g.local.score), 0) / l5.length) * 10) / 10;
    const ortg = Math.round((ppg / 71) * 1000) / 10;
    const drtg = Math.round((oppPpg / 71) * 1000) / 10;
    const form = l5.map((g) => {
      const isH = g.local?.club?.name === name;
      return (isH ? g.local.score > g.road.score : g.road.score > g.local.score) ? "W" : "L";
    });
    const last5 = l5.map((g) => {
      const isH = g.local?.club?.name === name;
      const my = isH ? g.local.score : g.road.score, op = isH ? g.road.score : g.local.score;
      return { date: String(g.date).slice(0, 10), opponent: isH ? g.road?.club?.name : g.local?.club?.name, venue: isH ? "H" : "A", gf: my, ga: op, score: `${my}-${op}`, result: my > op ? "W" : "L" };
    });
    return {
      name, shortName: abbr(name), color: colorFor(name),
      strength: Math.max(65, Math.min(96, Math.round(70 + winPct * 16 + netDiff * 0.65))),
      form, foulsAvg: 20.5, ppg, oppPpg, ortg, drtg, netRtg: Math.round((ortg - drtg) * 10) / 10, pace: 71, restDays: 3, isB2B: false, overRatePct: 50, last5
    };
  };

  const matches: any[] = [];
  for (const g of data) {
    const utc = g.utcDate || g.date;
    if (toAthensDate(utc) !== dateStr) continue;
    const homeName = g.local?.club?.name ?? "Home BC";
    const awayName = g.road?.club?.name ?? "Away BC";
    const refs = [g.referee1?.name, g.referee2?.name, g.referee3?.name].filter(Boolean);
    const h2h = playedBefore
      .filter((x) => (x.local?.club?.name === homeName && x.road?.club?.name === awayName) || (x.local?.club?.name === awayName && x.road?.club?.name === homeName))
      .slice(0, 4)
      .map((x) => ({ date: String(x.date).slice(0, 10), venue: x.local?.club?.name ?? homeName, homeScore: x.local?.score ?? 0, awayScore: x.road?.score ?? 0, cardsOrFouls: 41 }));

    matches.push({
      id: `el-${season}-${g.gameCode}`, sport: "euroleague", league: "EuroLeague", leagueSlug: "euroleague",
      country: "Europe", flag: "🇪🇺", tier: "EL", date: dateStr, time: toAthensTime(utc),
      status: g.played ? "finished" : "upcoming", minute: null,
      score: g.played && g.local?.score > 0 ? { home: g.local.score, away: g.road.score } : null,
      venue: g.venue?.name ?? `${homeName} Arena`,
      home: { ...buildTeam(homeName), logoUrl: g.local?.club?.images?.crest ?? undefined },
      away: { ...buildTeam(awayName), logoUrl: g.road?.club?.images?.crest ?? undefined },
      referee: defaultBasketballRef(refs[0] ?? "EuroLeague Crew TBA", "Europe", "euroleague"),
      h2h,
      origin: { mode: "LIVE", fixtureSource: `EuroLeague API v2 (${season})`, statsSource: "Real Last-5 & Season Results", refereeSource: refs.length > 0 ? "EuroLeague API" : "Crew TBA" }
    });
  }
  return { matches, diagnostic: { name: "EuroLeague v2", status: matches.length > 0 ? "ok" : "warn", count: matches.length, ms, detail: `${matches.length} matches` } };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const dateStr = url.searchParams.get("date") || toAthensDate(new Date().toISOString());
  const lang = url.searchParams.get("lang") === "en" ? "en" : "el";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return Response.json({ title: "Invalid date", detail: "Expected yyyy-MM-dd format." }, { status: 400 });
  }

  const forceRefresh = url.searchParams.get("live") === "true" || url.searchParams.get("refresh") === "true";
  const sql = getSql();
  const cacheKey = `slate:${dateStr}:${lang}:0:1`;
  const todayStr = toAthensDate(new Date().toISOString());
  const ttlMin = dateStr === todayStr ? 15 : 1440;

  if (sql) {
    await ensureTables();
    try {
      const rows = await sql`SELECT "PayloadJson", "UpdatedAt" FROM daily_slates WHERE "CacheKey" = ${cacheKey} LIMIT 1`;
      if (rows.length > 0) {
        const ageMin = (Date.now() - new Date(rows[0].UpdatedAt).getTime()) / 60_000;
        // Honor live/refresh requests (60s safety guard against accidental double-clicks/spam)
        if ((!forceRefresh && ageMin < ttlMin) || ageMin < 1) {
          return new Response(rows[0].PayloadJson, { headers: { "Content-Type": "application/json", "X-EdgePulse-Cache": "HIT" } });
        }
      }
    } catch (err) {
      console.error("Neon read error:", err);
    }
  }

  const apiFbKey = request.headers.get("x-apisports-key") || process.env.API_FOOTBALL_KEY;
  const tasks: Promise<{ matches: any[]; diagnostic: any }>[] = [fetchEspnNba(dateStr), fetchEuroLeague(dateStr)];
  if (apiFbKey) tasks.unshift(fetchApiFootball(dateStr, apiFbKey, sql));

  const [results, oddsRes] = await Promise.all([Promise.all(tasks), fetchUpcomingOdds()]);
  const allMatches = results.flatMap((r) => r.matches);
  const diagnostics = results.map((r) => r.diagnostic);
  if (oddsRes.diagnostic) diagnostics.push(oddsRes.diagnostic);

  const sorted = allMatches.sort((a, b) => {
    const sa = a.sport === "football" ? 0 : a.sport === "nba" ? 1 : 2;
    const sb = b.sport === "football" ? 0 : b.sport === "nba" ? 1 : 2;
    if (sa !== sb) return sa - sb;
    if (a.sport === "football") {
      const pa = FB_PRIORITY[a.league] ?? 50;
      const pb = FB_PRIORITY[b.league] ?? 50;
      if (pa !== pb) return pa - pb;
    }
    return String(a.time).localeCompare(String(b.time));
  });

  // Preload learned Elo ratings, league baselines, sport model_weights, and league-specific weights from Neon DB
  const eloMap = new Map<string, number>();
  const baselineMap = new Map<string, number>();
  const weightMap = new Map<string, { homeAdv: number; formWeight: number; o25Bias: number; bttsBias: number }>();
  const lgWeightMap = new Map<string, { homeAdv: number; o25Bias: number; bttsBias: number }>();
  const refStatsMap = new Map<string, { games: number; homeWinPct: number; drawPct: number; awayWinPct: number; over25Pct: number; bttsPct: number }>();
  if (sql) {
    try {
      const [elos, baselines, weights, lgWeights, refRows] = await Promise.all([
        sql`SELECT "Key","Elo" FROM team_elo`,
        sql`SELECT "Key","AvgTotal" FROM league_baselines WHERE "Games" >= 5`,
        sql`SELECT "Sport","HomeAdv","FormWeight","O25Bias","BttsBias" FROM model_weights`,
        sql`SELECT "Key","HomeAdv","O25Bias","BttsBias" FROM league_weights WHERE "SampleSize" >= 15`,
        sql`SELECT "RefereeName","Games","HomeWins","Draws","AwayWins","Over25","Btts" FROM referee_stats WHERE "Games" >= 1`
      ]);
      for (const e of elos) eloMap.set(String(e.Key), Number(e.Elo));
      for (const b of baselines) baselineMap.set(String(b.Key), Number(b.AvgTotal));
      for (const w of weights) {
        weightMap.set(String(w.Sport), {
          homeAdv: Number(w.HomeAdv), formWeight: Number(w.FormWeight),
          o25Bias: Number(w.O25Bias), bttsBias: Number(w.BttsBias)
        });
      }
      for (const lw of lgWeights) {
        lgWeightMap.set(String(lw.Key), {
          homeAdv: Number(lw.HomeAdv), o25Bias: Number(lw.O25Bias), bttsBias: Number(lw.BttsBias)
        });
      }
      for (const rr of refRows) {
        const g = Math.max(1, Number(rr.Games));
        refStatsMap.set(String(rr.RefereeName).toLowerCase(), {
          games: Number(rr.Games),
          homeWinPct: Math.round((Number(rr.HomeWins) / g) * 100),
          drawPct: Math.round((Number(rr.Draws) / g) * 100),
          awayWinPct: Math.round((Number(rr.AwayWins) / g) * 100),
          over25Pct: Math.round((Number(rr.Over25) / g) * 100),
          bttsPct: Math.round((Number(rr.Btts) / g) * 100)
        });
      }
    } catch { /* tables may not exist on very first run */ }
  }

  const items = sorted.map((m) => {
    const dbRef = m.referee && !m.referee.isEstimated ? refStatsMap.get(String(m.referee.name).toLowerCase()) : undefined;
    if (dbRef) {
      m.referee = {
        ...m.referee,
        gamesOfficiated: dbRef.games,
        homeWinPct: dbRef.homeWinPct,
        drawPct: dbRef.drawPct,
        awayWinPct: dbRef.awayWinPct,
        over25Pct: dbRef.over25Pct,
        bttsPct: dbRef.bttsPct,
        statsEstimated: dbRef.games < 3
      };
      m.origin = { ...m.origin, refereeSource: `Neon DB (${dbRef.games} ματς)` };
    }
    const w = weightMap.get(m.sport);
    const lw = lgWeightMap.get(`${m.sport}|${m.league}`);
    const hElo = eloMap.get(`${m.sport}|${m.home.name}`);
    const aElo = eloMap.get(`${m.sport}|${m.away.name}`);
    const priors = {
      o25Bias: lw?.o25Bias ?? w?.o25Bias ?? 0,
      bttsBias: lw?.bttsBias ?? w?.bttsBias ?? 0,
      leagueAvgGoals: m.sport === "football" ? baselineMap.get(`football|${m.league}`) : undefined,
      eloDiff: hElo !== undefined && aElo !== undefined ? hElo - aElo : undefined
    };
    const homeAdv = lw?.homeAdv ?? w?.homeAdv ?? 1.12;
    const pred = computePrediction(m, w?.formWeight ?? 65, homeAdv, 100, lang, priors);
    const mOdds = matchOdds(m, pred, oddsRes.events);
    return { match: m, prediction: pred, marketOdds: mOdds };
  });

  if (sql) {
    try {
      const withOdds = items.filter((it) => Boolean(it.marketOdds));
      if (withOdds.length > 0) {
        const matchIds = withOdds.map((it) => it.match.id);
        const openingRows = await sql`
          SELECT DISTINCT ON ("MatchId") "MatchId", "HomeOdd", "AwayOdd"
          FROM odds_snapshots
          WHERE "MatchId" = ANY(${matchIds})
          ORDER BY "MatchId", "CapturedAt" ASC`;
        const openMap = new Map<string, { oh: number; oa: number }>();
        for (const r of openingRows) {
          openMap.set(String(r.MatchId), { oh: Number(r.HomeOdd ?? 0), oa: Number(r.AwayOdd ?? 0) });
        }

        await Promise.all(
          withOdds.map((it) =>
            sql`INSERT INTO odds_snapshots ("MatchId", "Sport", "HomeTeam", "AwayTeam", "HomeOdd", "DrawOdd", "AwayOdd", "TotalLine", "OverOdd", "UnderOdd", "BookmakerCount", "CapturedAt")
              VALUES (${it.match.id}, ${it.match.sport}, ${it.match.home.name}, ${it.match.away.name}, ${it.marketOdds.homeOdd ?? null}, ${it.marketOdds.drawOdd ?? null}, ${it.marketOdds.awayOdd ?? null}, ${it.marketOdds.totalLine ?? null}, ${it.marketOdds.overOdd ?? null}, ${it.marketOdds.underOdd ?? null}, ${it.marketOdds.bookmakerCount}, now())`
          )
        );

        for (const it of withOdds) {
          const op = openMap.get(it.match.id);
          if (op) {
            it.marketOdds = {
              ...it.marketOdds,
              openingHomeOdd: op.oh || undefined,
              openingAwayOdd: op.oa || undefined,
              homeDropPct: op.oh > 1.01 && it.marketOdds.homeOdd ? Math.round(((op.oh - it.marketOdds.homeOdd) / op.oh) * 1000) / 10 : undefined,
              awayDropPct: op.oa > 1.01 && it.marketOdds.awayOdd ? Math.round(((op.oa - it.marketOdds.awayOdd) / op.oa) * 1000) / 10 : undefined
            };
          }
        }
      }
    } catch (err) {
      console.error("Odds snapshot error:", err);
    }
  }

  const payload = { date: dateStr, mode: "LIVE", syncedAt: new Date().toISOString(), diagnostics, items };
  const json = JSON.stringify(payload);

  if (sql) {
    try {
      await sql`INSERT INTO daily_slates ("CacheKey", "Date", "Lang", "Mode", "PayloadJson", "UpdatedAt")
        VALUES (${cacheKey}, ${dateStr}, ${lang}, 'LIVE', ${json}, now())
        ON CONFLICT ("CacheKey") DO UPDATE SET "PayloadJson" = EXCLUDED."PayloadJson", "UpdatedAt" = now()`;
      await sql`DELETE FROM daily_slates WHERE "UpdatedAt" < now() - interval '30 days'`;
      await sql`DELETE FROM odds_snapshots WHERE "CapturedAt" < now() - interval '30 days'`;
      await sql`DELETE FROM team_stats_cache WHERE "UpdatedAt" < now() - interval '14 days'`;
    } catch (err) {
      console.error("Neon write error:", err);
    }
  }

  return new Response(json, { headers: { "Content-Type": "application/json", "X-EdgePulse-Cache": "MISS" } });
}
