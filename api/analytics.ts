/* eslint-disable @typescript-eslint/no-explicit-any */
import backtestHandler from "./_lib/analytics/backtest.js";
import briefingHandler from "./_lib/analytics/briefing.js";
import eloHandler from "./_lib/analytics/elo.js";
import hitrateHandler from "./_lib/analytics/hitrate.js";
import performanceHandler from "./_lib/analytics/performance.js";

/**
 * Unified analytics router — consolidates 5 serverless functions into 1
 * so EdgePulse uses only 8 / 12 Vercel Hobby functions.
 */
export default async function handler(req: any, res: any) {
  const type = String(req.query?.type ?? "").toLowerCase();
  if (type === "hitrate") return hitrateHandler(req, res);
  if (type === "backtest") return backtestHandler(req, res);
  if (type === "elo") return eloHandler(req, res);
  if (type === "performance") return performanceHandler(req, res);
  if (type === "briefing") return briefingHandler(req, res);
  return res.status(400).json({ error: "Unknown analytics type. Use hitrate, backtest, elo, performance, or briefing." });
}
