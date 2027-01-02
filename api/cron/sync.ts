/* eslint-disable @typescript-eslint/no-explicit-any */
import { ensureTables, getSql } from "../_lib/db.js";
import { runAiLearningInsight, runLearningPipeline, runTeamAliasResolver, runWeeklyCalibration } from "../_lib/learning.js";

function athensDateOffset(daysOffset: number): string {
  const d = new Date(Date.now() + daysOffset * 86400_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Athens",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(d);
}

export default async function handler(req: any, res: any) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = String(req.headers?.authorization ?? "");
    if (auth !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ ok: false, error: "Unauthorized" });
    }
  }

  const task = String(req.query?.task ?? "");
  if (task === "calibrate") {
    const [cal, insight] = await Promise.all([runWeeklyCalibration(), runAiLearningInsight()]);
    return res.status(200).json({ ...cal, insight });
  }
  if (task === "aliases") {
    const al = await runTeamAliasResolver();
    return res.status(200).json(al);
  }

  const host = req.headers?.host;
  const proto = req.headers?.["x-forwarded-proto"] ?? "https";
  if (!host) return res.status(400).json({ ok: false, error: "Missing host header" });

  const today = athensDateOffset(0);
  const yesterday = athensDateOffset(-1);

  const syncDate = async (d: string) => {
    try {
      const r = await fetch(`${proto}://${host}/api/matches?date=${d}&live=true&fallback=false&lang=el`, {
        signal: AbortSignal.timeout(25000)
      });
      return { date: d, status: r.status, ok: r.ok };
    } catch (e: any) {
      return { date: d, status: 500, ok: false, error: String(e?.message ?? "err") };
    }
  };

  // Sync yesterday (captures final settled scores for Hit-Rate/Calibration/Backtesting) + today (fresh slate & odds snapshots)
  const [yRes, tRes] = await Promise.all([syncDate(yesterday), syncDate(today)]);

  // Rotate old cache rows so Neon stays fast and compact inside the free 1 GB tier
  let pruned = false;
  const sql = getSql();
  if (sql) {
    try {
      await ensureTables();
      await sql`DELETE FROM daily_slates WHERE "UpdatedAt" < now() - interval '30 days'`;
      await sql`DELETE FROM odds_snapshots WHERE "CapturedAt" < now() - interval '30 days'`;
      await sql`DELETE FROM team_stats_cache WHERE "UpdatedAt" < now() - interval '14 days'`;
      await sql`DELETE FROM ai_analyses WHERE "UpdatedAt" < now() - interval '7 days'`;
      pruned = true;
    } catch { /* ignore rotation failure if table absent */ }
  }

  // Self-learning: archive final scores, update Elo ratings & league baselines, auto-settle open bets
  let learning: any = null;
  try {
    learning = await runLearningPipeline();
  } catch { /* ignore */ }

  // Self-healing AI team alias resolver (resolves up to 20 unmatched teams via Gemini Flash)
  let aliases: any = null;
  try {
    aliases = await runTeamAliasResolver();
  } catch { /* ignore */ }

  return res.status(yRes.ok || tRes.ok ? 200 : 502).json({
    ok: yRes.ok || tRes.ok,
    synced: [yRes, tRes],
    pruned,
    learning,
    aliases,
    syncedAt: new Date().toISOString()
  });
}
