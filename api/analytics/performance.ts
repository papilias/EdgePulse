/* eslint-disable @typescript-eslint/no-explicit-any */
import { getSql } from "../_lib/db.js";
import { ensureLearningTables } from "../_lib/learning.js";

export default async function handler(_req: any, res: any) {
  const sql = getSql();
  if (!sql) return res.status(200).json({ modelWeights: [], alertsPerf: [], equityCurve: [] });
  await ensureLearningTables();

  const [weights, leagueWeights, brierScores, aiLogs, aliasRows, alertRows, metrics] = await Promise.all([
    sql`SELECT "Sport","HomeAdv","FormWeight","O25Bias","BttsBias","SampleSize","UpdatedAt" FROM model_weights ORDER BY "Sport"`,
    sql`SELECT "League","Sport","HomeAdv","O25Bias","BttsBias","SampleSize" FROM league_weights ORDER BY "SampleSize" DESC LIMIT 20`,
    sql`SELECT "ModelName","SampleSize","BrierScore" FROM brier_scores ORDER BY "BrierScore" ASC`,
    sql`SELECT "Category","Summary","CreatedAt" FROM ai_learning_log ORDER BY "CreatedAt" DESC LIMIT 12`,
    sql`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE "CanonicalName" <> '') AS resolved FROM team_aliases`,
    sql`SELECT "AlertType","Status","Profit" FROM alerts_log WHERE "Status" IN ('won','lost')`,
    sql`SELECT "Date","MatchesCount","HitRatePct","AvgClvPct","BetProfit","RoiPct" FROM daily_metrics ORDER BY "Date" ASC LIMIT 90`
  ]);

  const byType = new Map<string, { total: number; hits: number; profit: number }>();
  for (const r of alertRows) {
    const t = String(r.AlertType);
    const cur = byType.get(t) ?? { total: 0, hits: 0, profit: 0 };
    cur.total++;
    if (r.Status === "won") cur.hits++;
    cur.profit += Number(r.Profit ?? 0);
    byType.set(t, cur);
  }

  const aliasTotal = Number(aliasRows[0]?.total ?? 0);
  const aliasResolved = Number(aliasRows[0]?.resolved ?? 0);

  return res.status(200).json({
    modelWeights: weights.map((w: any) => ({
      sport: String(w.Sport),
      homeAdv: Number(w.HomeAdv),
      formWeight: Number(w.FormWeight),
      o25Bias: Number(w.O25Bias),
      bttsBias: Number(w.BttsBias),
      sampleSize: Number(w.SampleSize)
    })),
    leagueWeights: leagueWeights.map((l: any) => ({
      league: String(l.League),
      sport: String(l.Sport),
      homeAdv: Number(l.HomeAdv),
      o25Bias: Number(l.O25Bias),
      bttsBias: Number(l.BttsBias),
      sampleSize: Number(l.SampleSize)
    })),
    brierScores: brierScores.map((b: any) => ({
      modelName: String(b.ModelName),
      sampleSize: Number(b.SampleSize),
      brierScore: Number(b.BrierScore)
    })),
    aiLearningLog: aiLogs.map((a: any) => ({
      category: String(a.Category),
      summary: String(a.Summary),
      createdAt: String(a.CreatedAt)
    })),
    aliasStats: {
      total: aliasTotal,
      resolved: aliasResolved,
      pending: Math.max(0, aliasTotal - aliasResolved)
    },
    alertsPerf: [...byType.entries()].map(([alertType, v]) => ({
      alertType,
      total: v.total,
      hits: v.hits,
      hitRatePct: v.total > 0 ? Math.round((v.hits / v.total) * 1000) / 10 : 0,
      flatProfitUnits: Math.round(v.profit * 100) / 100,
      roiPct: v.total > 0 ? Math.round((v.profit / v.total) * 1000) / 10 : 0
    })).sort((a, b) => b.roiPct - a.roiPct),
    equityCurve: metrics.map((m: any) => ({
      date: String(m.Date),
      matches: Number(m.MatchesCount),
      hitRatePct: Number(m.HitRatePct),
      avgClvPct: Number(m.AvgClvPct ?? 0),
      betProfit: Number(m.BetProfit),
      roiPct: Number(m.RoiPct)
    }))
  });
}
