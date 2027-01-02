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
  await sql`
    CREATE TABLE IF NOT EXISTS team_aliases (
      "RawName" varchar(160) PRIMARY KEY,
      "CanonicalName" varchar(160) NOT NULL DEFAULT '',
      "Source" varchar(32) NOT NULL DEFAULT 'auto',
      "UpdatedAt" timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS league_weights (
      "Key" varchar(160) PRIMARY KEY,
      "Sport" varchar(24) NOT NULL,
      "League" varchar(128) NOT NULL,
      "HomeAdv" double precision NOT NULL DEFAULT 1.12,
      "O25Bias" double precision NOT NULL DEFAULT 0,
      "BttsBias" double precision NOT NULL DEFAULT 0,
      "ConfidenceScale" double precision NOT NULL DEFAULT 1,
      "SampleSize" integer NOT NULL DEFAULT 0,
      "UpdatedAt" timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS brier_scores (
      "ModelName" varchar(64) PRIMARY KEY,
      "SampleSize" integer NOT NULL DEFAULT 0,
      "BrierScore" double precision NOT NULL DEFAULT 0.25,
      "UpdatedAt" timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS ai_learning_log (
      "Id" serial PRIMARY KEY,
      "Category" varchar(40) NOT NULL,
      "Summary" text NOT NULL,
      "CreatedAt" timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS referee_stats (
      "RefereeName" varchar(128) PRIMARY KEY,
      "Sport" varchar(24) NOT NULL DEFAULT 'football',
      "Games" integer NOT NULL DEFAULT 0,
      "HomeWins" integer NOT NULL DEFAULT 0,
      "Draws" integer NOT NULL DEFAULT 0,
      "AwayWins" integer NOT NULL DEFAULT 0,
      "Over25" integer NOT NULL DEFAULT 0,
      "Btts" integer NOT NULL DEFAULT 0,
      "TotalGoals" integer NOT NULL DEFAULT 0,
      "UpdatedAt" timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_match_history_sport_date ON match_history ("Sport", "Date")`;
  await sql`CREATE INDEX IF NOT EXISTS idx_bet_tracker_status_match ON bet_tracker ("Status", "MatchId")`;
  await sql`CREATE INDEX IF NOT EXISTS idx_alerts_log_status_match ON alerts_log ("Status", "MatchId")`;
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

  // Automated DB self-healing & hygiene (keeps Neon clean, fast, and free of legacy bad rows)
  await sql`DELETE FROM match_history WHERE "League" IN ('GROUP-STAGE', 'REGULAR-SEASON') AND "HomeScore" = 0 AND "AwayScore" = 0`;
  await sql`DELETE FROM league_baselines WHERE "League" IN ('GROUP-STAGE', 'REGULAR-SEASON') AND "AvgTotal" = 0`;
  await sql`DELETE FROM team_elo WHERE "TeamName" <> btrim("TeamName")`;
  await sql`UPDATE model_weights SET "O25Bias" = 0, "BttsBias" = 0 WHERE "Sport" <> 'football' AND ("O25Bias" <> 0 OR "BttsBias" <> 0)`;
  await sql`DELETE FROM odds_snapshots WHERE "CapturedAt" IS NULL`;
  await sql`DELETE FROM ai_learning_log WHERE "Id" NOT IN (SELECT "Id" FROM ai_learning_log ORDER BY "CreatedAt" DESC LIMIT 100)`;

  // 1. Archive compact final scores from daily_slates into match_history
  const slates = await sql`SELECT "PayloadJson" FROM daily_slates ORDER BY "UpdatedAt" DESC LIMIT 45`;
  let archived = 0;
  for (const r of slates) {
    let slate: any;
    try { slate = JSON.parse(String(r.PayloadJson)); } catch { continue; }
    for (const it of slate?.items ?? []) {
      const m = it?.match;
      if (!m || m.status !== "finished" || !m.score) continue;
      if (m.score.home === null || m.score.home === undefined || m.score.away === null || m.score.away === undefined) continue;
      const hg = Number(m.score.home), ag = Number(m.score.away);
      const league = String(m.league ?? "").trim();
      if (!league || ((league === "GROUP-STAGE" || league === "REGULAR-SEASON") && hg === 0 && ag === 0)) continue;
      const homeTeam = String(m.home?.name ?? "Home").trim();
      const awayTeam = String(m.away?.name ?? "Away").trim();
      const refName = m.referee?.isEstimated ? null : String(m.referee?.name ?? "").trim().slice(0, 128) || null;
      await sql`INSERT INTO match_history ("MatchId","Sport","League","Date","HomeTeam","AwayTeam","HomeScore","AwayScore","RefereeName")
        VALUES (${String(m.id)}, ${String(m.sport)}, ${league}, ${String(m.date)}, ${homeTeam}, ${awayTeam}, ${hg}, ${ag}, ${refName})
        ON CONFLICT ("MatchId") DO NOTHING`;
      archived++;
    }
  }

  // 2. Recompute real Elo ratings from match_history chronologically (and cache scores in memory to avoid N+1 queries)
  const games = await sql`SELECT "MatchId","Sport","League","Date","HomeTeam","AwayTeam","HomeScore","AwayScore" FROM match_history ORDER BY "Date" ASC, "MatchId" ASC`;
  const scoreById = new Map<string, { hg: number; ag: number }>();
  const eloMap = new Map<string, { sport: string; team: string; elo: number; games: number }>();
  const lgMap = new Map<string, { sport: string; league: string; games: number; totalSum: number; o25: number; btts: number }>();

  for (const g of games) {
    const sport = String(g.Sport);
    const hg = Number(g.HomeScore), ag = Number(g.AwayScore);
    scoreById.set(String(g.MatchId), { hg, ag });
    const homeTeam = String(g.HomeTeam).trim();
    const awayTeam = String(g.AwayTeam).trim();
    const hKey = `${sport}|${homeTeam}`, aKey = `${sport}|${awayTeam}`;
    const h = eloMap.get(hKey) ?? { sport, team: homeTeam, elo: 1500, games: 0 };
    const a = eloMap.get(aKey) ?? { sport, team: awayTeam, elo: 1500, games: 0 };
    const k = sport === "football" ? 24 : 18;
    const expectedH = 1 / (1 + Math.pow(10, (a.elo - (h.elo + 55)) / 400));
    const scoreH = hg > ag ? 1 : hg === ag ? 0.5 : 0;
    h.elo += k * (scoreH - expectedH);
    a.elo += k * ((1 - scoreH) - (1 - expectedH));
    h.games++; a.games++;
    eloMap.set(hKey, h); eloMap.set(aKey, a);

    const league = String(g.League).trim();
    const lKey = `${sport}|${league}`;
    const lb = lgMap.get(lKey) ?? { sport, league, games: 0, totalSum: 0, o25: 0, btts: 0 };
    lb.games++;
    lb.totalSum += hg + ag;
    if (sport === "football") {
      if (hg + ag >= 3) lb.o25++;
      if (hg > 0 && ag > 0) lb.btts++;
    }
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

  // 3. Auto-settle open bets in bet_tracker using in-memory match_history map (zero N+1)
  const openBets = await sql`SELECT "Id","MatchId","Matchup","Pick","Odd","Stake" FROM bet_tracker WHERE "Status" = 'open'`;
  let settled = 0;
  for (const b of openBets) {
    const sc = scoreById.get(String(b.MatchId));
    if (!sc) continue;
    const won = gradePick(String(b.Pick), String(b.Matchup), sc.hg, sc.ag);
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
      // Detect market-vs-model conflict (sharp drop against our pick)
      const pickLbl = String(p.bestPick?.shortLabel ?? "").toUpperCase();
      if ((pickLbl.startsWith("1") && (mo?.awayDropPct ?? 0) >= 7) || (pickLbl.startsWith("2") && (mo?.homeDropPct ?? 0) >= 7)) {
        types.push("MARKET CONFLICT");
      }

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
    const sc = scoreById.get(String(a.MatchId));
    if (!sc) continue;
    const won = gradePick(String(a.Pick), String(a.Matchup), sc.hg, sc.ag);
    if (won === null) continue;
    const odd = Number(a.Odd) > 1.01 ? Number(a.Odd) : 1.5;
    const profit = won ? Math.round((odd - 1) * 100) / 100 : -1;
    await sql`UPDATE alerts_log SET "Status" = ${won ? "won" : "lost"}, "Profit" = ${profit}, "SettledAt" = now() WHERE "Id" = ${Number(a.Id)}`;
  }

  // 5. Upsert today's daily_metrics snapshot for Equity Curve (including real AvgClvPct from odds_snapshots)
  const todayAthens = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Athens", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const betRows = await sql`SELECT "Stake","Profit","Status" FROM bet_tracker WHERE "Status" IN ('won','lost')`;
  let staked = 0, betProfit = 0;
  for (const br of betRows) { staked += Number(br.Stake ?? 0); betProfit += Number(br.Profit ?? 0); }
  const alertRows = await sql`SELECT "Status" FROM alerts_log WHERE "Status" IN ('won','lost')`;
  const aWon = alertRows.filter((x: any) => x.Status === "won").length;
  const hitPct = alertRows.length > 0 ? Math.round((aWon / alertRows.length) * 1000) / 10 : 0;
  const roiPct = staked > 0 ? Math.round((betProfit / staked) * 1000) / 10 : 0;
  let avgClvPct = 0;
  try {
    const clvRows = await sql`
      WITH bounds AS (
        SELECT "MatchId",
               (array_agg("HomeOdd" ORDER BY "CapturedAt" ASC))[1] AS open_h,
               (array_agg("HomeOdd" ORDER BY "CapturedAt" DESC))[1] AS close_h
        FROM odds_snapshots
        WHERE "HomeOdd" IS NOT NULL AND "HomeOdd" > 1.01
        GROUP BY "MatchId"
        HAVING count(*) >= 2
      )
      SELECT AVG(((open_h - close_h) / close_h) * 100.0) AS avg_clv FROM bounds WHERE open_h > 1.01 AND close_h > 1.01`;
    if (clvRows.length > 0 && clvRows[0].avg_clv !== null) {
      avgClvPct = Math.round(Number(clvRows[0].avg_clv) * 100) / 100;
    }
  } catch { /* ignore */ }
  await sql`INSERT INTO daily_metrics ("Date","MatchesCount","HitRatePct","AvgClvPct","BetProfit","RoiPct","UpdatedAt")
    VALUES (${todayAthens}, ${games.length}, ${hitPct}, ${avgClvPct}, ${Math.round(betProfit * 100) / 100}, ${roiPct}, now())
    ON CONFLICT ("Date") DO UPDATE SET "MatchesCount" = EXCLUDED."MatchesCount", "HitRatePct" = EXCLUDED."HitRatePct", "AvgClvPct" = EXCLUDED."AvgClvPct", "BetProfit" = EXCLUDED."BetProfit", "RoiPct" = EXCLUDED."RoiPct", "UpdatedAt" = now()`;

  // 5b. Rebuild real referee_stats from match_history (0 extra API quota — compounds every single day)
  const refAgg = new Map<string, { sport: string; games: number; hw: number; dr: number; aw: number; o25: number; btts: number; tg: number }>();
  const refGames = await sql`SELECT "Sport","RefereeName","HomeScore","AwayScore" FROM match_history WHERE "RefereeName" IS NOT NULL AND btrim("RefereeName") <> ''`;
  for (const rg of refGames) {
    const rn = String(rg.RefereeName).trim();
    if (!rn || /\btba\b/i.test(rn)) continue;
    const hg = Number(rg.HomeScore), ag = Number(rg.AwayScore);
    const cur = refAgg.get(rn) ?? { sport: String(rg.Sport), games: 0, hw: 0, dr: 0, aw: 0, o25: 0, btts: 0, tg: 0 };
    cur.games++;
    if (hg > ag) cur.hw++;
    else if (hg === ag) cur.dr++;
    else cur.aw++;
    cur.tg += hg + ag;
    if (String(rg.Sport) === "football") {
      if (hg + ag >= 3) cur.o25++;
      if (hg > 0 && ag > 0) cur.btts++;
    }
    refAgg.set(rn, cur);
  }
  for (const [rn, v] of refAgg.entries()) {
    await sql`INSERT INTO referee_stats ("RefereeName","Sport","Games","HomeWins","Draws","AwayWins","Over25","Btts","TotalGoals","UpdatedAt")
      VALUES (${rn}, ${v.sport}, ${v.games}, ${v.hw}, ${v.dr}, ${v.aw}, ${v.o25}, ${v.btts}, ${v.tg}, now())
      ON CONFLICT ("RefereeName") DO UPDATE SET "Games" = EXCLUDED."Games", "HomeWins" = EXCLUDED."HomeWins", "Draws" = EXCLUDED."Draws", "AwayWins" = EXCLUDED."AwayWins", "Over25" = EXCLUDED."Over25", "Btts" = EXCLUDED."Btts", "TotalGoals" = EXCLUDED."TotalGoals", "UpdatedAt" = now()`;
  }

  // 5c. Compute live Brier Score across finished predictions in daily_slates (lower = better probability accuracy)
  const brierSeen = new Set<string>();
  const brierAcc = new Map<string, { n: number; sumSq: number }>();
  for (const r of slates) {
    let slate: any;
    try { slate = JSON.parse(String(r.PayloadJson)); } catch { continue; }
    for (const it of slate?.items ?? []) {
      const m = it?.match, p = it?.prediction;
      if (!m || !p || m.status !== "finished" || !m.score || brierSeen.has(m.id)) continue;
      brierSeen.add(m.id);
      const hg = Number(m.score.home), ag = Number(m.score.away);
      const won = gradePick(String(p.bestPick?.shortLabel ?? p.bestPick?.label ?? ""), `${m.home?.name ?? ""} vs ${m.away?.name ?? ""}`, hg, ag);
      if (won === null) continue;
      const prob = Math.max(0.05, Math.min(0.95, Number(p.bestPick?.prob ?? (Number(p.bestPick?.confidence ?? 50) / 100))));
      const err2 = Math.pow(prob - (won ? 1 : 0), 2);
      const key = `${m.sport}:best_pick`;
      const cur = brierAcc.get(key) ?? { n: 0, sumSq: 0 };
      cur.n++; cur.sumSq += err2;
      brierAcc.set(key, cur);
    }
  }
  for (const [modelName, v] of brierAcc.entries()) {
    if (v.n < 5) continue;
    await sql`INSERT INTO brier_scores ("ModelName","SampleSize","BrierScore","UpdatedAt")
      VALUES (${modelName}, ${v.n}, ${Math.round((v.sumSq / v.n) * 10000) / 10000}, now())
      ON CONFLICT ("ModelName") DO UPDATE SET "SampleSize" = EXCLUDED."SampleSize", "BrierScore" = EXCLUDED."BrierScore", "UpdatedAt" = now()`;
  }

  return { archived, elos: eloMap.size, baselines: lgMap.size, referees: refAgg.size, settled, alertsLogged, brierModels: brierAcc.size };
}

export async function runWeeklyCalibration() {
  const sql = getSql();
  if (!sql) return { ok: false, updated: 0 };
  await ensureLearningTables();

  const slates = await sql`SELECT "PayloadJson" FROM daily_slates ORDER BY "UpdatedAt" DESC LIMIT 60`;
  const stats = new Map<string, { n: number; predO25: number; actO25: number; predBtts: number; actBtts: number; predH: number; actH: number }>();
  const lgStats = new Map<string, { sport: string; league: string; n: number; predO25: number; actO25: number; predBtts: number; actBtts: number; predH: number; actH: number }>();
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
      const lg = String(m.league ?? "").trim();
      const s = stats.get(sp) ?? { n: 0, predO25: 0, actO25: 0, predBtts: 0, actBtts: 0, predH: 0, actH: 0 };
      s.n++;
      s.predO25 += Number(p.over25 ?? 0.5);
      s.actO25 += hg + ag >= 3 ? 1 : 0;
      s.predBtts += Number(p.bttsYes ?? 0.5);
      s.actBtts += hg > 0 && ag > 0 ? 1 : 0;
      s.predH += Number(p.homeProb ?? 0.45);
      s.actH += hg > ag ? 1 : 0;
      stats.set(sp, s);

      if (sp === "football" && lg) {
        const lKey = `${sp}|${lg}`;
        const ls = lgStats.get(lKey) ?? { sport: sp, league: lg, n: 0, predO25: 0, actO25: 0, predBtts: 0, actBtts: 0, predH: 0, actH: 0 };
        ls.n++;
        ls.predO25 += Number(p.over25 ?? 0.5);
        ls.actO25 += hg + ag >= 3 ? 1 : 0;
        ls.predBtts += Number(p.bttsYes ?? 0.5);
        ls.actBtts += hg > 0 && ag > 0 ? 1 : 0;
        ls.predH += Number(p.homeProb ?? 0.45);
        ls.actH += hg > ag ? 1 : 0;
        lgStats.set(lKey, ls);
      }
    }
  }

  let updated = 0;
  for (const [sport, s] of stats.entries()) {
    if (s.n < 10) continue; // Wait for meaningful sample before shifting weights
    const o25Err = s.actO25 / s.n - s.predO25 / s.n;
    const bttsErr = s.actBtts / s.n - s.predBtts / s.n;
    const hErr = s.actH / s.n - s.predH / s.n;
    const homeAdv = Math.max(1.04, Math.min(1.2, Math.round((1.12 + hErr * 0.25) * 1000) / 1000));
    const o25Bias = sport === "football" ? Math.max(-0.08, Math.min(0.08, Math.round((o25Err * 0.35) * 1000) / 1000)) : 0;
    const bttsBias = sport === "football" ? Math.max(-0.08, Math.min(0.08, Math.round((bttsErr * 0.35) * 1000) / 1000)) : 0;

    await sql`INSERT INTO model_weights ("Sport","HomeAdv","FormWeight","O25Bias","BttsBias","SampleSize","UpdatedAt")
      VALUES (${sport}, ${homeAdv}, 65, ${o25Bias}, ${bttsBias}, ${s.n}, now())
      ON CONFLICT ("Sport") DO UPDATE SET "HomeAdv" = EXCLUDED."HomeAdv", "O25Bias" = EXCLUDED."O25Bias", "BttsBias" = EXCLUDED."BttsBias", "SampleSize" = EXCLUDED."SampleSize", "UpdatedAt" = now()`;
    updated++;
  }

  // League-specific auto-calibration (Bundesliga != Serie A != Premier League)
  let leaguesUpdated = 0;
  for (const [lKey, ls] of lgStats.entries()) {
    if (ls.n < 15) continue;
    const o25Err = ls.actO25 / ls.n - ls.predO25 / ls.n;
    const bttsErr = ls.actBtts / ls.n - ls.predBtts / ls.n;
    const hErr = ls.actH / ls.n - ls.predH / ls.n;
    const homeAdv = Math.max(1.03, Math.min(1.22, Math.round((1.12 + hErr * 0.3) * 1000) / 1000));
    const o25Bias = Math.max(-0.1, Math.min(0.1, Math.round((o25Err * 0.4) * 1000) / 1000));
    const bttsBias = Math.max(-0.1, Math.min(0.1, Math.round((bttsErr * 0.4) * 1000) / 1000));
    await sql`INSERT INTO league_weights ("Key","Sport","League","HomeAdv","O25Bias","BttsBias","ConfidenceScale","SampleSize","UpdatedAt")
      VALUES (${lKey}, ${ls.sport}, ${ls.league}, ${homeAdv}, ${o25Bias}, ${bttsBias}, 1, ${ls.n}, now())
      ON CONFLICT ("Key") DO UPDATE SET "HomeAdv" = EXCLUDED."HomeAdv", "O25Bias" = EXCLUDED."O25Bias", "BttsBias" = EXCLUDED."BttsBias", "SampleSize" = EXCLUDED."SampleSize", "UpdatedAt" = now()`;
    leaguesUpdated++;
  }

  await sql`INSERT INTO ai_learning_log ("Category","Summary")
    VALUES ('calibration', ${`Recalibrated ${updated} sports & ${leaguesUpdated} leagues from ${seen.size} settled matches.`})`;

  return { ok: true, updated, leaguesUpdated, calibratedAt: new Date().toISOString() };
}

/**
 * Self-Healing AI Team Alias Resolver:
 * Maps unmatched team names from API-Football to canonical search names via Gemini Flash once,
 * storing them permanently in Neon DB so Last-5 & odds coverage improves automatically over time.
 */
export async function runTeamAliasResolver() {
  const sql = getSql();
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!sql) return { ok: false, resolved: 0, reason: "no_db" };
  await ensureLearningTables();
  const pending = await sql`SELECT "RawName" FROM team_aliases WHERE "CanonicalName" = '' ORDER BY "UpdatedAt" DESC LIMIT 20`;
  if (pending.length === 0) return { ok: true, resolved: 0, pending: 0 };
  if (!geminiKey) return { ok: false, resolved: 0, pending: pending.length, reason: "no_gemini_key" };

  const names = pending.map((r: any) => String(r.RawName));
  try {
    const prompt = `Map each football club name to its most common English search name used by ESPN/TheSportsDB (e.g. "Al-Hilal Saudi FC" -> "Al-Hilal", "AFC Bournemouth" -> "Bournemouth"). Return strict JSON object {"raw":"canonical"}.\n\n${JSON.stringify(names)}`;
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(geminiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.1 } }),
      signal: AbortSignal.timeout(12000)
    });
    if (!r.ok) return { ok: false, resolved: 0, pending: pending.length, reason: `http_${r.status}` };
    const doc = await r.json();
    const text = doc?.candidates?.[0]?.content?.parts?.[0]?.text;
    const mapping = text ? JSON.parse(text) : {};
    let resolved = 0;
    for (const raw of names) {
      const canon = String(mapping?.[raw] ?? "").trim();
      if (!canon) continue;
      await sql`UPDATE team_aliases SET "CanonicalName" = ${canon.slice(0, 160)}, "Source" = 'gemini', "UpdatedAt" = now() WHERE "RawName" = ${raw}`;
      resolved++;
    }
    if (resolved > 0) {
      await sql`INSERT INTO ai_learning_log ("Category","Summary")
        VALUES ('team_aliases', ${`AI resolved ${resolved} unmatched team aliases automatically.`})`;
    }
    return { ok: true, resolved, pending: pending.length - resolved };
  } catch (e: any) {
    return { ok: false, resolved: 0, pending: pending.length, reason: String(e?.message ?? "err") };
  }
}

/**
 * Generates a structured AI post-mortem insight from recent lost alerts and records it in ai_learning_log.
 */
export async function runAiLearningInsight() {
  const sql = getSql();
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!sql || !geminiKey) return { ok: false };
  await ensureLearningTables();
  const lost = await sql`SELECT "Matchup","League","AlertType","Pick","Odd","Confidence" FROM alerts_log WHERE "Status" = 'lost' ORDER BY "SettledAt" DESC NULLS LAST LIMIT 15`;
  if (lost.length < 3) return { ok: true, skipped: true };
  try {
    const prompt = `Είσαι quant αναλυτής του EdgePulse. Εξέτασε τα χαμένα alerts και γράψε 1 σύντομη πρόταση στα ελληνικά (<=220 χαρακτήρες) με το βασικό μάθημα για το μοντέλο. Strict JSON: {"insight":"..."}.\n\n${JSON.stringify(lost)}`;
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(geminiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.25 } }),
      signal: AbortSignal.timeout(12000)
    });
    if (!r.ok) return { ok: false };
    const doc = await r.json();
    const parsed = JSON.parse(doc?.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}");
    const insight = String(parsed.insight ?? "").trim().slice(0, 300);
    if (!insight) return { ok: false };
    await sql`INSERT INTO ai_learning_log ("Category","Summary") VALUES ('postmortem', ${insight})`;
    return { ok: true, insight };
  } catch {
    return { ok: false };
  }
}
