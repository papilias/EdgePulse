/* eslint-disable @typescript-eslint/no-explicit-any */
import { ensureTables, getSql } from "../_lib/db.js";

export default async function handler(req: any, res: any) {
  const sql = getSql();
  if (!sql) return res.status(200).json({ total: 0, hits: 0, hitRatePct: 0, flatProfitUnits: 0, roiPct: 0, avgOdd: 0 });

  const minEv = Number(req.query?.minEv ?? 0);
  const minConf = Number(req.query?.minConf ?? 0);
  const sport = String(req.query?.sport ?? "all").toLowerCase();
  const div1Only = String(req.query?.div1Only ?? "false") === "true";

  try {
    await ensureTables();
    const rows = await sql`SELECT "PayloadJson" FROM daily_slates ORDER BY "UpdatedAt" DESC LIMIT 60`;
    const seen = new Set<string>();
    let total = 0, hits = 0, profit = 0, oddSum = 0;

    for (const r of rows) {
      let slate: any;
      try { slate = JSON.parse(String(r.PayloadJson)); } catch { continue; }
      for (const it of slate?.items ?? []) {
        const m = it?.match, p = it?.prediction;
        if (!m || !p || m.status !== "finished" || !m.score) continue;
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        if (sport !== "all" && String(m.sport).toLowerCase() !== sport) continue;
        if (div1Only && !["Div 1", "UCL", "UEL", "UECL", "NBA", "EL"].includes(String(m.tier))) continue;
        if (Number(p.bestPick?.confidence ?? 0) < minConf) continue;
        if (minEv > 0 && Number(it.marketOdds?.bestValuePct ?? -999) < minEv) continue;

        const hg = Number(m.score.home ?? 0), ag = Number(m.score.away ?? 0);
        const lbl = String(p.bestPick?.shortLabel ?? "").toUpperCase();
        const hs = String(m.home?.shortName ?? "").toUpperCase();
        const as = String(m.away?.shortName ?? "").toUpperCase();
        const won = lbl.startsWith("1X") ? hg >= ag
          : lbl.startsWith("X2") ? ag >= hg
          : lbl.startsWith("1") || lbl.startsWith(`ML ${hs}`) ? hg > ag
          : lbl.startsWith("2") || lbl.startsWith(`ML ${as}`) ? ag > hg
          : lbl.includes("OVER 1.5") ? hg + ag >= 2
          : lbl.includes("OVER 2.5") ? hg + ag >= 3
          : lbl.includes("UNDER 2.5") ? hg + ag <= 2
          : lbl.includes("U 3.5") || lbl.includes("UNDER 3.5") ? hg + ag <= 3
          : lbl.includes("2-3") ? hg + ag >= 2 && hg + ag <= 3
          : lbl.includes("GG") ? hg > 0 && ag > 0
          : false;

        const odd = Number(p.bestPick?.fairOdd ?? 1.5) > 1.01 ? Number(p.bestPick.fairOdd) : 1.5;
        total++;
        oddSum += odd;
        if (won) { hits++; profit += odd - 1; } else { profit -= 1; }
      }
    }

    return res.status(200).json({
      total,
      hits,
      hitRatePct: total > 0 ? Math.round((hits / total) * 1000) / 10 : 0,
      flatProfitUnits: Math.round(profit * 100) / 100,
      roiPct: total > 0 ? Math.round((profit / total) * 1000) / 10 : 0,
      avgOdd: total > 0 ? Math.round((oddSum / total) * 100) / 100 : 0
    });
  } catch {
    return res.status(200).json({ total: 0, hits: 0, hitRatePct: 0, flatProfitUnits: 0, roiPct: 0, avgOdd: 0 });
  }
}
