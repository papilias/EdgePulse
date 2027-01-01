/* eslint-disable @typescript-eslint/no-explicit-any */
import { getSql } from "./_lib/db.js";
import { ensureLearningTables } from "./_lib/learning.js";

export default async function handler(req: any, res: any) {
  const sql = getSql();
  if (!sql) return res.status(200).json({ bets: [], summary: { totalBets: 0, settled: 0, won: 0, totalStaked: 0, netProfit: 0, roiPct: 0, winRatePct: 0 } });
  await ensureLearningTables();

  if (req.method === "POST") {
    const b = req.body ?? {};
    const matchId = String(b.matchId ?? "").trim();
    const matchup = String(b.matchup ?? "").trim();
    const league = String(b.league ?? "").trim();
    const pick = String(b.pick ?? "").trim();
    const odd = Number(b.odd ?? 0);
    const stake = Number(b.stake ?? 0);
    if (!matchId || !pick || odd <= 1 || stake <= 0) {
      return res.status(400).json({ error: "Invalid bet payload" });
    }
    const inserted = await sql`INSERT INTO bet_tracker ("MatchId","Matchup","League","Pick","Odd","Stake","Status")
      VALUES (${matchId}, ${matchup}, ${league}, ${pick}, ${odd}, ${stake}, 'open')
      RETURNING "Id","MatchId","Matchup","League","Pick","Odd","Stake","Status","Profit","PlacedAt","SettledAt"`;
    return res.status(201).json(inserted[0]);
  }

  if (req.method === "DELETE") {
    const id = Number(req.query?.id ?? 0);
    if (!id) return res.status(400).json({ error: "Missing id" });
    await sql`DELETE FROM bet_tracker WHERE "Id" = ${id}`;
    return res.status(200).json({ ok: true });
  }

  const rows = await sql`SELECT "Id","MatchId","Matchup","League","Pick","Odd","Stake","Status","Profit","PlacedAt","SettledAt" FROM bet_tracker ORDER BY "PlacedAt" DESC LIMIT 200`;
  let totalStaked = 0, netProfit = 0, settled = 0, won = 0;
  for (const r of rows) {
    if (r.Status === "won" || r.Status === "lost") {
      settled++;
      totalStaked += Number(r.Stake ?? 0);
      netProfit += Number(r.Profit ?? 0);
      if (r.Status === "won") won++;
    }
  }
  return res.status(200).json({
    bets: rows.map((r: any) => ({
      id: Number(r.Id), matchId: r.MatchId, matchup: r.Matchup, league: r.League,
      pick: r.Pick, odd: Number(r.Odd), stake: Number(r.Stake), status: r.Status,
      profit: r.Profit === null ? null : Number(r.Profit),
      placedAt: r.PlacedAt, settledAt: r.SettledAt
    })),
    summary: {
      totalBets: rows.length,
      settled,
      won,
      totalStaked: Math.round(totalStaked * 100) / 100,
      netProfit: Math.round(netProfit * 100) / 100,
      roiPct: totalStaked > 0 ? Math.round((netProfit / totalStaked) * 1000) / 10 : 0,
      winRatePct: settled > 0 ? Math.round((won / settled) * 1000) / 10 : 0
    }
  });
}
