/* eslint-disable @typescript-eslint/no-explicit-any */
import { getSql } from "../_lib/db.js";
import { ensureLearningTables } from "../_lib/learning.js";

export default async function handler(_req: any, res: any) {
  const sql = getSql();
  if (!sql) return res.status(200).json({ modelWeights: [], alertsPerf: [], equityCurve: [] });
  await ensureLearningTables();

  const [weights, alertRows, metrics] = await Promise.all([
    sql`SELECT "Sport","HomeAdv","FormWeight","O25Bias","BttsBias","SampleSize","UpdatedAt" FROM model_weights ORDER BY "Sport"`,
    sql`SELECT "AlertType","Status","Profit" FROM alerts_log WHERE "Status" IN ('won','lost')`,
    sql`SELECT "Date","MatchesCount","HitRatePct","BetProfit","RoiPct" FROM daily_metrics ORDER BY "Date" ASC LIMIT 90`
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

  return res.status(200).json({
    modelWeights: weights.map((w: any) => ({
      sport: String(w.Sport),
      homeAdv: Number(w.HomeAdv),
      formWeight: Number(w.FormWeight),
      o25Bias: Number(w.O25Bias),
      bttsBias: Number(w.BttsBias),
      sampleSize: Number(w.SampleSize)
    })),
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
      betProfit: Number(m.BetProfit),
      roiPct: Number(m.RoiPct)
    }))
  });
}
