/* eslint-disable @typescript-eslint/no-explicit-any */
import { ensureTables, getSql } from "../_lib/db.js";

function gradePick(shortLabel: string, homeShort: string, awayShort: string, hg: number, ag: number): boolean | null {
  const lbl = shortLabel.toUpperCase();
  if (lbl.startsWith("1X")) return hg >= ag;
  if (lbl.startsWith("X2")) return ag >= hg;
  if (lbl.startsWith("1") || lbl.startsWith(`ML ${homeShort.toUpperCase()}`)) return hg > ag;
  if (lbl.startsWith("2") || lbl.startsWith(`ML ${awayShort.toUpperCase()}`)) return ag > hg;
  if (lbl.includes("OVER 1.5")) return hg + ag >= 2;
  if (lbl.includes("OVER 2.5")) return hg + ag >= 3;
  if (lbl.includes("UNDER 2.5")) return hg + ag <= 2;
  if (lbl.includes("U 3.5") || lbl.includes("UNDER 3.5")) return hg + ag <= 3;
  if (lbl.includes("2-3")) return hg + ag >= 2 && hg + ag <= 3;
  if (lbl.includes("GG")) return hg > 0 && ag > 0;
  return null;
}

export default async function handler(_req: any, res: any) {
  const sql = getSql();
  if (!sql) return res.status(200).json({ totalFinished: 0, bestPickHits: 0, bestPickPct: 0, winnerHits: 0, winnerPct: 0, bySport: [], clvTracked: 0, avgClvPct: 0, calibration: [] });

  try {
    await ensureTables();
    const rows = await sql`SELECT "PayloadJson" FROM daily_slates ORDER BY "UpdatedAt" DESC LIMIT 40`;
    const seen = new Set<string>();
    const bySport = new Map<string, { total: number; hits: number }>();
    const buckets = [
      { label: "<55%", min: 0, max: 54, total: 0, hits: 0, predSum: 0 },
      { label: "55–64%", min: 55, max: 64, total: 0, hits: 0, predSum: 0 },
      { label: "65–74%", min: 65, max: 74, total: 0, hits: 0, predSum: 0 },
      { label: "75%+", min: 75, max: 100, total: 0, hits: 0, predSum: 0 }
    ];
    let total = 0, bestHits = 0, winHits = 0;

    for (const r of rows) {
      let slate: any;
      try { slate = JSON.parse(String(r.PayloadJson)); } catch { continue; }
      for (const it of slate?.items ?? []) {
        const m = it?.match, p = it?.prediction;
        if (!m || !p || m.status !== "finished" || !m.score) continue;
        if (seen.has(m.id)) continue;
        seen.add(m.id);

        const hg = Number(m.score.home ?? 0), ag = Number(m.score.away ?? 0);
        const actualWinner = hg > ag ? "1" : hg === ag ? "X" : "2";
        const predWinner = p.homeProb >= p.awayProb && p.homeProb >= (p.drawProb ?? 0) ? "1"
          : (p.drawProb ?? 0) >= p.awayProb ? "X" : "2";

        total++;
        const won = actualWinner === predWinner;
        if (won) winHits++;

        const g = gradePick(String(p.bestPick?.shortLabel ?? ""), String(m.home?.shortName ?? ""), String(m.away?.shortName ?? ""), hg, ag);
        const bestWon = g ?? won;
        if (bestWon) bestHits++;

        const conf = Number(p.bestPick?.confidence ?? 0);
        const bk = buckets.find((b) => conf >= b.min && conf <= b.max);
        if (bk) {
          bk.total++;
          if (bestWon) bk.hits++;
          bk.predSum += conf;
        }

        const sp = String(m.sport ?? "football");
        const cur = bySport.get(sp) ?? { total: 0, hits: 0 };
        cur.total++;
        if (bestWon) cur.hits++;
        bySport.set(sp, cur);
      }
    }

    let clvTracked = 0, clvSum = 0;
    const snaps = await sql`SELECT "MatchId", "HomeOdd", "CapturedAt" FROM odds_snapshots ORDER BY "CapturedAt" ASC`;
    const grouped = new Map<string, number[]>();
    for (const s of snaps) {
      const h = Number(s.HomeOdd ?? 0);
      if (h > 1.01) {
        const id = String(s.MatchId);
        const arr = grouped.get(id) ?? [];
        arr.push(h);
        grouped.set(id, arr);
      }
    }
    for (const arr of grouped.values()) {
      if (arr.length >= 2) {
        clvSum += (arr[0] / arr[arr.length - 1] - 1) * 100;
        clvTracked++;
      }
    }

    const calibration = buckets
      .filter((b) => b.total > 0)
      .map((b) => {
        const predictedPct = Math.round((b.predSum / b.total) * 10) / 10;
        const actualPct = Math.round((b.hits / b.total) * 1000) / 10;
        return { label: b.label, total: b.total, hits: b.hits, predictedPct, actualPct, diffPct: Math.round((actualPct - predictedPct) * 10) / 10 };
      });

    return res.status(200).json({
      totalFinished: total,
      bestPickHits: bestHits,
      bestPickPct: total > 0 ? Math.round((bestHits / total) * 1000) / 10 : 0,
      winnerHits: winHits,
      winnerPct: total > 0 ? Math.round((winHits / total) * 1000) / 10 : 0,
      bySport: [...bySport.entries()].map(([sport, v]) => ({ sport, total: v.total, hits: v.hits, pct: v.total > 0 ? Math.round((v.hits / v.total) * 1000) / 10 : 0 })),
      clvTracked,
      avgClvPct: clvTracked > 0 ? Math.round((clvSum / clvTracked) * 100) / 100 : 0,
      calibration
    });
  } catch {
    return res.status(200).json({ totalFinished: 0, bestPickHits: 0, bestPickPct: 0, winnerHits: 0, winnerPct: 0, bySport: [], clvTracked: 0, avgClvPct: 0, calibration: [] });
  }
}
