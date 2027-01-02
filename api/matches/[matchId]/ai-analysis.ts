/* eslint-disable @typescript-eslint/no-explicit-any */
import { ensureTables, getSql } from "../../_lib/db.js";

async function fetchJsonSafe(url: string, headers?: Record<string, string>) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(9000) });
    if (!r.ok) return null;
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const matchId = String(req.query?.matchId ?? "");
  const dateStr = String(req.query?.date ?? "");
  const isEl = String(req.query?.lang ?? "el").toLowerCase() !== "en";
  const lang = isEl ? "el" : "en";
  const refresh = String(req.query?.refresh ?? "false") === "true";

  const sql = getSql();
  const cronSecret = process.env.CRON_SECRET;
  const isCronAuth = Boolean(cronSecret && String(req.headers?.authorization ?? "") === `Bearer ${cronSecret}`);
  if (sql) {
    try {
      await ensureTables();
      const cached = await sql`SELECT "PayloadJson", "UpdatedAt" FROM ai_analyses WHERE "MatchId" = ${matchId} AND "Lang" = ${lang} LIMIT 1`;
      if (cached.length > 0) {
        const ageMs = Date.now() - new Date(cached[0].UpdatedAt).getTime();
        const allowRefresh = refresh && (isCronAuth || ageMs > 5 * 60_000);
        if (!allowRefresh && ageMs < 4 * 3600_000) {
          const dto = JSON.parse(String(cached[0].PayloadJson));
          return res.status(200).json({ ...dto, cached: true });
        }
      }
    } catch { /* ignore */ }
  }

  let item: any = null;
  if (sql) {
    const rows = dateStr
      ? await sql`SELECT "PayloadJson" FROM daily_slates WHERE "Date" = ${dateStr} ORDER BY "UpdatedAt" DESC LIMIT 4`
      : await sql`SELECT "PayloadJson" FROM daily_slates ORDER BY "UpdatedAt" DESC LIMIT 8`;
    for (const r of rows) {
      try {
        const slate = JSON.parse(String(r.PayloadJson));
        item = (slate?.items ?? []).find((x: any) => x?.match?.id === matchId);
        if (item) break;
      } catch { /* ignore */ }
    }
  }
  if (!item) return res.status(404).json({ error: "Match not found" });

  const injuries: string[] = [];
  const apiFbKey = process.env.API_FOOTBALL_KEY;
  if (matchId.startsWith("apifb-") && apiFbKey) {
    const fid = matchId.slice("apifb-".length);
    const injDoc = await fetchJsonSafe(`https://v3.football.api-sports.io/injuries?fixture=${encodeURIComponent(fid)}`, { "x-apisports-key": apiFbKey });
    for (const el of (injDoc?.response ?? []).slice(0, 12)) {
      if (el?.player?.name) injuries.push(`${el.player.name} (${el.team?.name ?? "Team"}): ${el.player.reason ?? "Absent"}`);
    }
  }

  const m = item.match, p = item.prediction, mo = item.marketOdds;
  let result: any = null;
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const payloadObj = {
        match: `${m.home.name} vs ${m.away.name}`,
        sport: m.sport, league: m.league, bestPick: p.bestPick,
        expectedHome: p.expectedHome, expectedAway: p.expectedAway,
        homeLast5: m.home.form, awayLast5: m.away.form,
        marketOdds: mo ?? null, injuries
      };
      const prompt = isEl
        ? `Είσαι αθλητικός αναλυτής στοιχήματος. ΜΗΝ αλλάξεις τα μαθηματικά. Βάσει ΜΟΝΟ των δεδομένων JSON, επέστρεψε αυστηρά έγκυρο JSON: tag ('High Value'|'Solid'|'Trap Game'|'Skip'), confidenceAdjust (-10..10), summary (2-3 προτάσεις στα ελληνικά), bullets (3-5 σύντομα bullets), risks (1-3 κίνδυνοι), verdict ('Παίζεται'|'Περίμενε ενδεκάδες'|'Skip').\n\n${JSON.stringify(payloadObj)}`
        : `You are a sports betting analyst. Do NOT alter model math. Return strict JSON: tag ('High Value'|'Solid'|'Trap Game'|'Skip'), confidenceAdjust (-10..10), summary, bullets (3-5), risks (1-3), verdict ('Play'|'Wait for lineups'|'Skip').\n\n${JSON.stringify(payloadObj)}`;

      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(geminiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.25 } }),
        signal: AbortSignal.timeout(12000)
      });
      if (r.ok) {
        const doc = await r.json();
        const text = doc?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          const parsed = JSON.parse(text);
          result = {
            matchId, mode: "gemini", tag: parsed.tag ?? "Solid",
            confidenceAdjust: Math.max(-10, Math.min(10, Number(parsed.confidenceAdjust ?? 0))),
            summary: String(parsed.summary ?? ""),
            bullets: Array.isArray(parsed.bullets) ? parsed.bullets : [],
            risks: Array.isArray(parsed.risks) ? parsed.risks : [],
            injuries, verdict: String(parsed.verdict ?? (isEl ? "Παίζεται" : "Play")),
            updatedAt: new Date().toISOString(), cached: false
          };
        }
      }
    } catch { /* fallback to rules */ }
  }

  if (!result) {
    const hasLast5 = (m.home.last5?.length ?? 0) > 0 || (m.away.last5?.length ?? 0) > 0;
    const bullets: string[] = [];
    const risks: string[] = [];
    if (hasLast5) bullets.push(isEl ? `Φόρμα (Last-5): ${m.home.shortName} [${(m.home.form ?? []).join("")}] vs ${m.away.shortName} [${(m.away.form ?? []).join("")}].` : `Form (Last-5): ${m.home.shortName} [${(m.home.form ?? []).join("")}] vs ${m.away.shortName} [${(m.away.form ?? []).join("")}].`);
    if (mo?.bestValuePct >= 4) bullets.push(isEl ? `Θετικό +EV: +${mo.bestValuePct}% (${mo.bestValueSide}).` : `Positive +EV: +${mo.bestValuePct}% (${mo.bestValueSide}).`);
    if (mo?.sharpEdgePct >= 2 && mo?.sharpBook) bullets.push(isEl ? `No-Vig Edge vs ${mo.sharpBook}: +${mo.sharpEdgePct}% (${mo.sharpEdgeSide}).` : `No-Vig Edge vs ${mo.sharpBook}: +${mo.sharpEdgePct}% (${mo.sharpEdgeSide}).`);
    if (injuries.length > 0) bullets.push(isEl ? `Απουσίες (${injuries.length}): ${injuries.slice(0, 3).join(" • ")}.` : `Absences (${injuries.length}): ${injuries.slice(0, 3).join(" • ")}.`);
    if (!hasLast5) risks.push(isEl ? "Λείπουν ακόμα πραγματικά Last-5 στατιστικά." : "Real Last-5 stats are not available yet.");
    if (risks.length === 0) risks.push(isEl ? "Φυσιολογική διακύμανση — τήρησε bankroll management." : "Normal variance — use bankroll management.");
    const tag = !hasLast5 && !mo ? "Skip" : (mo?.bestValuePct >= 6 || mo?.sharpEdgePct >= 3) ? "High Value" : p.bestPick?.confidence >= 65 ? "Solid" : "Trap Game";
    result = {
      matchId, mode: "rules", tag, confidenceAdjust: hasLast5 ? 0 : -6,
      summary: isEl ? `Αξιολόγηση για «${p.bestPick?.label}» (${p.bestPick?.confidence}%, fair @${Number(p.bestPick?.fairOdd ?? 0).toFixed(2)}).` : `Assessment for ${p.bestPick?.label} (${p.bestPick?.confidence}%).`,
      bullets, risks, injuries,
      verdict: tag === "Skip" ? "Skip" : tag === "Trap Game" ? (isEl ? "Περίμενε ενδεκάδες" : "Wait for lineups") : (isEl ? "Παίζεται" : "Play"),
      updatedAt: new Date().toISOString(), cached: false
    };
  }

  if (sql) {
    try {
      await sql`INSERT INTO ai_analyses ("MatchId", "Lang", "Mode", "PayloadJson", "UpdatedAt")
        VALUES (${matchId}, ${lang}, ${result.mode}, ${JSON.stringify(result)}, now())
        ON CONFLICT ("MatchId", "Lang") DO UPDATE SET "Mode" = EXCLUDED."Mode", "PayloadJson" = EXCLUDED."PayloadJson", "UpdatedAt" = now()`;
    } catch { /* ignore */ }
  }

  return res.status(200).json(result);
}
