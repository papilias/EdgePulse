/* eslint-disable @typescript-eslint/no-explicit-any */
import { ensureTables, getSql } from "../../_lib/db.js";

async function fetchJsonSafe(url: string, headers?: Record<string, string>) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(9000) });
    if (!r.ok) return null;
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
}

export default async function handler(req: any, res: any) {
  const matchId = String(req.query?.matchId ?? "");
  const sport = String(req.query?.sport ?? "football");
  const sql = getSql();
  const cacheKey = `mc:${matchId}`;

  if (sql) {
    try {
      await ensureTables();
      const rows = await sql`SELECT "PayloadJson", "UpdatedAt" FROM team_stats_cache WHERE "Key" = ${cacheKey} LIMIT 1`;
      // Short 2-minute TTL so live substitutions, cards & boxscores update promptly
      if (rows.length > 0 && Date.now() - new Date(rows[0].UpdatedAt).getTime() < 2 * 60_000) {
        return res.status(200).json(JSON.parse(String(rows[0].PayloadJson)));
      }
    } catch { /* ignore */ }
  }

  let result: any = { matchId, sport, source: "No live boxscore provider for this fixture", teamStats: [], players: [], injuries: [], lineups: [], substitutions: [] };

  if (matchId.startsWith("apifb-") && process.env.API_FOOTBALL_KEY) {
    const fid = matchId.slice("apifb-".length);
    const headers = { "x-apisports-key": process.env.API_FOOTBALL_KEY };
    const [statsDoc, injDoc, lineupsDoc, subsDoc] = await Promise.all([
      fetchJsonSafe(`https://v3.football.api-sports.io/fixtures/statistics?fixture=${encodeURIComponent(fid)}`, headers),
      fetchJsonSafe(`https://v3.football.api-sports.io/injuries?fixture=${encodeURIComponent(fid)}`, headers),
      fetchJsonSafe(`https://v3.football.api-sports.io/fixtures/lineups?fixture=${encodeURIComponent(fid)}`, headers),
      fetchJsonSafe(`https://v3.football.api-sports.io/fixtures/events?fixture=${encodeURIComponent(fid)}&type=subst`, headers)
    ]);

    const sArr = statsDoc?.response ?? [];
    if (sArr.length >= 2) {
      const hMap = new Map<string, string>(), aMap = new Map<string, string>(), order: string[] = [];
      for (const st of sArr[0]?.statistics ?? []) { hMap.set(st.type, String(st.value ?? "0")); order.push(st.type); }
      for (const st of sArr[1]?.statistics ?? []) { aMap.set(st.type, String(st.value ?? "0")); }
      const lines = order.map((label) => ({ label, home: hMap.get(label) ?? "—", away: aMap.get(label) ?? "—" }));
      if (lines.some((l) => (l.home !== "—" && l.home !== "0" && l.home !== "0%") || (l.away !== "—" && l.away !== "0" && l.away !== "0%"))) {
        result.teamStats = lines;
      }
    }

    result.injuries = (injDoc?.response ?? []).slice(0, 20).map((it: any) => ({
      player: it.player?.name ?? "", team: it.team?.name ?? "", reason: it.player?.reason ?? "Out"
    })).filter((x: any) => x.player);

    const numberByTeamPlayer = new Map<string, number>();
    const findNum = (team: string, name: string): number | undefined => {
      const tLow = team.toLowerCase();
      const nLow = name.toLowerCase().trim();
      const exact = numberByTeamPlayer.get(`${tLow}|${nLow}`);
      if (exact !== undefined) return exact;
      const parts = nLow.split(/\s+/);
      const last = parts[parts.length - 1] ?? "";
      if (last.length >= 3) {
        for (const [k, v] of numberByTeamPlayer.entries()) {
          if (!k.startsWith(`${tLow}|`)) continue;
          const kName = k.slice(tLow.length + 1);
          if (kName.endsWith(last) || kName.includes(last)) return v;
        }
      }
      return undefined;
    };

    result.lineups = (lineupsDoc?.response ?? []).slice(0, 2).map((t: any) => {
      const tName = String(t.team?.name ?? "");
      const tLow = tName.toLowerCase();
      for (const x of [...(t.startXI ?? []), ...(t.substitutes ?? [])]) {
        const pn = String(x.player?.name ?? "").toLowerCase().trim();
        const num = Number(x.player?.number ?? 0);
        if (pn && num > 0) numberByTeamPlayer.set(`${tLow}|${pn}`, num);
      }
      return {
        team: tName, formation: t.formation ?? "", coach: t.coach?.name ?? null,
        startXi: (t.startXI ?? []).map((x: any) => ({ name: x.player?.name ?? "", number: Number(x.player?.number ?? 0), pos: x.player?.pos ?? "", grid: x.player?.grid ?? null }))
      };
    }).filter((l: any) => l.startXi.length > 0);

    result.substitutions = (subsDoc?.response ?? []).map((e: any) => {
      const team = String(e.team?.name ?? "");
      const playerOut = String(e.player?.name ?? "");
      const playerIn = String(e.assist?.name ?? "");
      return {
        minute: Number(e.time?.elapsed ?? 0),
        team,
        playerOut,
        playerIn,
        playerOutNumber: findNum(team, playerOut),
        playerInNumber: findNum(team, playerIn)
      };
    }).filter((s: any) => s.playerOut && s.playerIn);

    result.source = result.teamStats.length > 0 || result.lineups.length > 0
      ? "API-Football v3 (Real Boxscore, Lineups & Injuries)"
      : "No live statistics feed for this fixture yet";
  } else if (matchId.startsWith("espn-nba-")) {
    const eid = matchId.slice("espn-nba-".length);
    const doc = await fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${encodeURIComponent(eid)}`);
    const tArr = doc?.boxscore?.teams ?? [];
    if (tArr.length >= 2) {
      const hMap = new Map<string, string>(), aMap = new Map<string, string>(), order: string[] = [];
      for (const s of tArr[0]?.statistics ?? []) { hMap.set(s.label, s.displayValue ?? "—"); order.push(s.label); }
      for (const s of tArr[1]?.statistics ?? []) { aMap.set(s.label, s.displayValue ?? "—"); }
      result.teamStats = order.map((label) => ({ label, home: hMap.get(label) ?? "—", away: aMap.get(label) ?? "—" }));
      result.source = "ESPN NBA (Official Live Boxscore)";
    }
  }

  if (sql && (result.teamStats.length > 0 || result.injuries.length > 0 || result.lineups.length > 0)) {
    try {
      await sql`INSERT INTO team_stats_cache ("Key", "Sport", "TeamName", "Season", "PayloadJson", "UpdatedAt")
        VALUES (${cacheKey}, ${result.sport}, ${matchId}, ${String(new Date().getUTCFullYear())}, ${JSON.stringify(result)}, now())
        ON CONFLICT ("Key") DO UPDATE SET "PayloadJson" = EXCLUDED."PayloadJson", "UpdatedAt" = now()`;
    } catch { /* ignore */ }
  }

  return res.status(200).json(result);
}
