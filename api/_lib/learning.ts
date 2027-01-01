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
  await sql`
    CREATE TABLE IF NOT EXISTS model_weights (
      "Sport" varchar(24) PRIMARY KEY,
      "HomeAdv" double precision NOT NULL DEFAULT 1.12,
      "FormWeight" integer NOT NULL DEFAULT 65,
      "O25Bias" double precision NOT NULL DEFAULT 0,
      "BttsBias" double precision NOT NULL DEFAULT 0,
      "SampleSize" integer NOT NULL DEFAULT 0,
      "UpdatedAt" timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS alerts_log (
      "Id" serial PRIMARY KEY,
      "MatchId" varchar(96) NOT NULL,
      "AlertType" varchar(32) NOT NULL,
      "Matchup" varchar(200) NOT NULL,
      "League" varchar(128) NOT NULL,
      "Pick" varchar(128) NOT NULL,
      "Odd" double precision NOT NULL,
      "Confidence" integer NOT NULL,
      "Status" varchar(16) NOT NULL DEFAULT 'open',
      "Profit" double precision,
      "CreatedAt" timestamptz NOT NULL DEFAULT now(),
      "SettledAt" timestamptz,
      UNIQUE ("MatchId", "AlertType")
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS daily_metrics (
      "Date" varchar(16) PRIMARY KEY,
      "MatchesCount" integer NOT NULL DEFAULT 0,
      "HitRatePct" double precision NOT NULL DEFAULT 0,
      "AvgClvPct" double precision NOT NULL DEFAULT 0,
      "BetProfit" double precision NOT NULL DEFAULT 0,
      "RoiPct" double precision NOT NULL DEFAULT 0,
      "UpdatedAt" timestamptz NOT NULL DEFAULT now()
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

  // 4. Record & auto-settle smart alerts in alerts_log
  let alertsLogged = 0;
  for (const r of slates.slice(0, 8)) {
    let slate: any;
    try { slate = JSON.parse(String(r.PayloadJson)); } catch { continue; }
    for (const it of slate?.items ?? []) {
      const m = it?.match, p = it?.prediction, mo = it?.marketOdds;
      if (!m || !p) continue;
      const isFb = m.sport === "football";
      const hasReal = !isFb || (m.home?.last5?.length ?? 0) > 0 || (m.away?.last5?.length ?? 0) > 0 || Boolean(mo);
      if (!hasReal) continue;
      const types: string[] = [];
      if (mo?.sharpEdgePct >= 1.5 && mo?.bestValuePct > 0 && Number(p.bestPick?.confidence ?? 0) >= 60) types.push("GOLD PICK");
      if ((mo?.homeDropPct ?? 0) >= 7 || (mo?.awayDropPct ?? 0) >= 7) types.push("STEAM MOVE");
      if (isFb && Number(p.over25 ?? 0) >= 0.65 && Number(p.bttsYes ?? 0) >= 0.62) types.push("GOAL FEST");
      if (Number(p.bestPick?.confidence ?? 0) >= 72) types.push("HIGH CONF");

      const matchup = `${m.home?.name ?? "Home"} vs ${m.away?.name ?? "Away"}`;
      const pick = String(p.bestPick?.shortLabel ?? p.bestPick?.label ?? "");
      const odd = Number(p.bestPick?.fairOdd ?? 1.5);
      const conf = Number(p.bestPick?.confidence ?? 0);
      for (const t of types) {
        await sql`INSERT INTO alerts_log ("MatchId","AlertType","Matchup","League","Pick","Odd","Confidence","Status")
          VALUES (${String(m.id)}, ${t}, ${matchup}, ${String(m.league ?? "")}, ${pick}, ${odd}, ${conf}, 'open')
          ON CONFLICT ("MatchId","AlertType") DO NOTHING`;
        alertsLogged++;
      }
    }
  }

  const openAlerts = await sql`SELECT "Id","MatchId","Matchup","Pick","Odd" FROM alerts_log WHERE "Status" = 'open'`;
  for (const a of openAlerts) {
    const mh = await sql`SELECT "HomeScore","AwayScore" FROM match_history WHERE "MatchId" = ${String(a.MatchId)} LIMIT 1`;
    if (mh.length === 0) continue;
    const won = gradePick(String(a.Pick), String(a.Matchup), Number(mh[0].HomeScore), Number(mh[0].AwayScore));
    if (won === null) continue;
    const odd = Number(a.Odd) > 1.01 ? Number(a.Odd) : 1.5;
    const profit = won ? Math.round((odd - 1) * 100) / 100 : -1;
    await sql`UPDATE alerts_log SET "Status" = ${won ? "won" : "lost"}, "Profit" = ${profit}, "SettledAt" = now() WHERE "Id" = ${Number(a.Id)}`;
  }

  // 5. Upsert today's daily_metrics snapshot for Equity Curve
  const todayAthens = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Athens", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const betRows = await sql`SELECT "Stake","Profit","Status" FROM bet_tracker WHERE "Status" IN ('won','lost')`;
  let staked = 0, betProfit = 0;
  for (const br of betRows) { staked += Number(br.Stake ?? 0); betProfit += Number(br.Profit ?? 0); }
  const alertRows = await sql`SELECT "Status" FROM alerts_log WHERE "Status" IN ('won','lost')`;
  const aWon = alertRows.filter((x: any) => x.Status === "won").length;
  const hitPct = alertRows.length > 0 ? Math.round((aWon / alertRows.length) * 1000) / 10 : 0;
  const roiPct = staked > 0 ? Math.round((betProfit / staked) * 1000) / 10 : 0;
  await sql`INSERT INTO daily_metrics ("Date","MatchesCount","HitRatePct","AvgClvPct","BetProfit","RoiPct","UpdatedAt")
    VALUES (${todayAthens}, ${games.length}, ${hitPct}, 0, ${Math.round(betProfit * 100) / 100}, ${roiPct}, now())
    ON CONFLICT ("Date") DO UPDATE SET "MatchesCount" = EXCLUDED."MatchesCount", "HitRatePct" = EXCLUDED."HitRatePct", "BetProfit" = EXCLUDED."BetProfit", "RoiPct" = EXCLUDED."RoiPct", "UpdatedAt" = now()`;

  return { archived, elos: eloMap.size, baselines: lgMap.size, settled, alertsLogged };
}

export async function runWeeklyCalibration() {
  const sql = getSql();
  if (!sql) return { ok: false, updated: 0 };
  await ensureLearningTables();

  const slates = await sql`SELECT "PayloadJson" FROM daily_slates ORDER BY "UpdatedAt" DESC LIMIT 60`;
  const stats = new Map<string, { n: number; predO25: number; actO25: number; predBtts: number; actBtts: number; predH: number; actH: number }>();
  const seen = new Set<string>();

  for (const r of slates) {
    let slate: any;
    try { slate = JSON.parse(String(r.PayloadJson)); } catch { continue; }
    for (const it of slate?.items ?? []) {
      const m = it?.match, p = it?.prediction;
      if (!m || !p || m.status !== "finished" || !m.score || seen.has(m.id)) continue;
      seen.add(m.id);
      const hg = Number(m.score.home ?? 0), ag = Number(m.score.away ?? 0);
      const sp = String(m.sport ?? "football");
      const s = stats.get(sp) ?? { n: 0, predO25: 0, actO25: 0, predBtts: 0, actBtts: 0, predH: 0, actH: 0 };
      s.n++;
      s.predO25 += Number(p.over25 ?? 0.5);
      s.actO25 += hg + ag >= 3 ? 1 : 0;
      s.predBtts += Number(p.bttsYes ?? 0.5);
      s.actBtts += hg > 0 && ag > 0 ? 1 : 0;
      s.predH += Number(p.homeProb ?? 0.45);
      s.actH += hg > ag ? 1 : 0;
      stats.set(sp, s);
    }
  }

  let updated = 0;
  for (const [sport, s] of stats.entries()) {
    if (s.n < 10) continue; // Wait for meaningful sample before shifting weights
    const o25Err = s.actO25 / s.n - s.predO25 / s.n;
    const bttsErr = s.actBtts / s.n - s.predBtts / s.n;
    const hErr = s.actH / s.n - s.predH / s.n;
    const homeAdv = Math.max(1.04, Math.min(1.2, Math.round((1.12 + hErr * 0.25) * 1000) / 1000));
    const o25Bias = Math.max(-0.08, Math.min(0.08, Math.round((o25Err * 0.35) * 1000) / 1000));
    const bttsBias = Math.max(-0.08, Math.min(0.08, Math.round((bttsErr * 0.35) * 1000) / 1000));

    await sql`INSERT INTO model_weights ("Sport","HomeAdv","FormWeight","O25Bias","BttsBias","SampleSize","UpdatedAt")
      VALUES (${sport}, ${homeAdv}, 65, ${o25Bias}, ${bttsBias}, ${s.n}, now())
      ON CONFLICT ("Sport") DO UPDATE SET "HomeAdv" = EXCLUDED."HomeAdv", "O25Bias" = EXCLUDED."O25Bias", "BttsBias" = EXCLUDED."BttsBias", "SampleSize" = EXCLUDED."SampleSize", "UpdatedAt" = now()`;
    updated++;
  }

  return { ok: true, updated, calibratedAt: new Date().toISOString() };
}
