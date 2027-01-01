/* eslint-disable @typescript-eslint/no-explicit-any */
import { ensureTables, getSql } from "./db.js";

export async function ensureLearningTables() {
  const sql = getSql();
  if (!sql) return;
  await ensureTables();
  await sql`
    CREATE TABLE IF NOT EXISTS match_history (
      "MatchId" varchar(96) PRIMARY KEY,
      "Sport" varchar(24) NOT NULL,
      "League" varchar(128) NOT NULL,
      "Date" varchar(16) NOT NULL,
      "HomeTeam" varchar(128) NOT NULL,
      "AwayTeam" varchar(128) NOT NULL,
      "HomeScore" integer NOT NULL,
      "AwayScore" integer NOT NULL,
      "RefereeName" varchar(128)
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS team_elo (
      "Key" varchar(160) PRIMARY KEY,
      "Sport" varchar(24) NOT NULL,
      "TeamName" varchar(128) NOT NULL,
      "Elo" double precision NOT NULL,
      "Games" integer NOT NULL,
      "UpdatedAt" timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS league_baselines (
      "Key" varchar(160) PRIMARY KEY,
      "Sport" varchar(24) NOT NULL,
      "League" varchar(128) NOT NULL,
      "Games" integer NOT NULL,
      "AvgTotal" double precision NOT NULL,
      "Over25Pct" double precision NOT NULL,
      "BttsPct" double precision NOT NULL,
      "UpdatedAt" timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS bet_tracker (
      "Id" serial PRIMARY KEY,
      "MatchId" varchar(96) NOT NULL,
      "Matchup" varchar(200) NOT NULL,
      "League" varchar(128) NOT NULL,
      "Pick" varchar(128) NOT NULL,
      "Odd" double precision NOT NULL,
      "Stake" double precision NOT NULL,
      "Status" varchar(16) NOT NULL DEFAULT 'open',
      "Profit" double precision,
      "PlacedAt" timestamptz NOT NULL DEFAULT now(),
      "SettledAt" timestamptz
    )`;
}

function gradePick(pick: string, matchup: string, hg: number, ag: number): boolean | null {
  const lbl = pick.toUpperCase();
  const [homeName = ""] = matchup.split(" vs ");
  const hToken = homeName.trim().slice(0, 3).toUpperCase();
  if (lbl.startsWith("1X")) return hg >= ag;
  if (lbl.startsWith("X2")) return ag >= hg;
  if (lbl.startsWith("1 ") || lbl === "1" || (lbl.startsWith("ML ") && hToken && lbl.includes(hToken))) return hg > ag;
  if (lbl.startsWith("2 ") || lbl === "2" || lbl.startsWith("ML ")) return ag > hg;
  if (lbl.includes("OVER 1.5")) return hg + ag >= 2;
  if (lbl.includes("OVER 2.5")) return hg + ag >= 3;
  if (lbl.includes("UNDER 2.5")) return hg + ag <= 2;
  if (lbl.includes("U 3.5") || lbl.includes("UNDER 3.5")) return hg + ag <= 3;
  if (lbl.includes("2-3")) return hg + ag >= 2 && hg + ag <= 3;
  if (lbl.includes("GG") || lbl.includes("BTTS")) return hg > 0 && ag > 0;
  return null;
}

export async function runLearningPipeline() {
  const sql = getSql();
  if (!sql) return { archived: 0, elos: 0, baselines: 0, settled: 0 };
  await ensureLearningTables();

  // 1. Archive compact final scores from daily_slates into match_history
  const slates = await sql`SELECT "PayloadJson" FROM daily_slates ORDER BY "UpdatedAt" DESC LIMIT 45`;
  let archived = 0;
  for (const r of slates) {
    let slate: any;
    try { slate = JSON.parse(String(r.PayloadJson)); } catch { continue; }
    for (const it of slate?.items ?? []) {
      const m = it?.match;
      if (!m || m.status !== "finished" || !m.score) continue;
      const hg = Number(m.score.home ?? 0), ag = Number(m.score.away ?? 0);
      const refName = m.referee?.isEstimated ? null : String(m.referee?.name ?? "").slice(0, 128) || null;
      await sql`INSERT INTO match_history ("MatchId","Sport","League","Date","HomeTeam","AwayTeam","HomeScore","AwayScore","RefereeName")
        VALUES (${String(m.id)}, ${String(m.sport)}, ${String(m.league)}, ${String(m.date)}, ${String(m.home?.name ?? "Home")}, ${String(m.away?.name ?? "Away")}, ${hg}, ${ag}, ${refName})
        ON CONFLICT ("MatchId") DO NOTHING`;
      archived++;
    }
  }

  // 2. Recompute real Elo ratings from match_history chronologically
  const games = await sql`SELECT "MatchId","Sport","League","Date","HomeTeam","AwayTeam","HomeScore","AwayScore" FROM match_history ORDER BY "Date" ASC, "MatchId" ASC`;
  const eloMap = new Map<string, { sport: string; team: string; elo: number; games: number }>();
  const lgMap = new Map<string, { sport: string; league: string; games: number; totalSum: number; o25: number; btts: number }>();

  for (const g of games) {
    const sport = String(g.Sport);
    const hg = Number(g.HomeScore), ag = Number(g.AwayScore);
    const hKey = `${sport}|${g.HomeTeam}`, aKey = `${sport}|${g.AwayTeam}`;
    const h = eloMap.get(hKey) ?? { sport, team: String(g.HomeTeam), elo: 1500, games: 0 };
    const a = eloMap.get(aKey) ?? { sport, team: String(g.AwayTeam), elo: 1500, games: 0 };
    const k = sport === "football" ? 24 : 18;
    const expectedH = 1 / (1 + Math.pow(10, (a.elo - (h.elo + 55)) / 400));
    const scoreH = hg > ag ? 1 : hg === ag ? 0.5 : 0;
    h.elo += k * (scoreH - expectedH);
    a.elo += k * ((1 - scoreH) - (1 - expectedH));
    h.games++; a.games++;
    eloMap.set(hKey, h); eloMap.set(aKey, a);

    const lKey = `${sport}|${g.League}`;
    const lb = lgMap.get(lKey) ?? { sport, league: String(g.League), games: 0, totalSum: 0, o25: 0, btts: 0 };
    lb.games++;
    lb.totalSum += hg + ag;
    if (hg + ag >= 3) lb.o25++;
    if (hg > 0 && ag > 0) lb.btts++;
    lgMap.set(lKey, lb);
  }

  for (const [key, v] of eloMap.entries()) {
    await sql`INSERT INTO team_elo ("Key","Sport","TeamName","Elo","Games","UpdatedAt")
      VALUES (${key}, ${v.sport}, ${v.team}, ${Math.round(v.elo * 10) / 10}, ${v.games}, now())
      ON CONFLICT ("Key") DO UPDATE SET "Elo" = EXCLUDED."Elo", "Games" = EXCLUDED."Games", "UpdatedAt" = now()`;
  }
  for (const [key, v] of lgMap.entries()) {
    await sql`INSERT INTO league_baselines ("Key","Sport","League","Games","AvgTotal","Over25Pct","BttsPct","UpdatedAt")
      VALUES (${key}, ${v.sport}, ${v.league}, ${v.games}, ${Math.round((v.totalSum / v.games) * 100) / 100}, ${Math.round((v.o25 / v.games) * 1000) / 10}, ${Math.round((v.btts / v.games) * 1000) / 10}, now())
      ON CONFLICT ("Key") DO UPDATE SET "Games" = EXCLUDED."Games", "AvgTotal" = EXCLUDED."AvgTotal", "Over25Pct" = EXCLUDED."Over25Pct", "BttsPct" = EXCLUDED."BttsPct", "UpdatedAt" = now()`;
  }

  // 3. Auto-settle open bets in bet_tracker using match_history
  const openBets = await sql`SELECT "Id","MatchId","Matchup","Pick","Odd","Stake" FROM bet_tracker WHERE "Status" = 'open'`;
  let settled = 0;
  for (const b of openBets) {
    const mh = await sql`SELECT "HomeScore","AwayScore" FROM match_history WHERE "MatchId" = ${String(b.MatchId)} LIMIT 1`;
    if (mh.length === 0) continue;
    const hg = Number(mh[0].HomeScore), ag = Number(mh[0].AwayScore);
    const won = gradePick(String(b.Pick), String(b.Matchup), hg, ag);
    if (won === null) continue;
    const odd = Number(b.Odd), stake = Number(b.Stake);
    const profit = won ? Math.round((stake * (odd - 1)) * 100) / 100 : -Math.round(stake * 100) / 100;
    await sql`UPDATE bet_tracker SET "Status" = ${won ? "won" : "lost"}, "Profit" = ${profit}, "SettledAt" = now() WHERE "Id" = ${Number(b.Id)}`;
    settled++;
  }

  return { archived, elos: eloMap.size, baselines: lgMap.size, settled };
}
