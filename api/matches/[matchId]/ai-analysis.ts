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
      const cached = await sql`SELECT "Mode", "PayloadJson", "UpdatedAt" FROM ai_analyses WHERE "MatchId" = ${matchId} AND "Lang" = ${lang} LIMIT 1`;
      if (cached.length > 0 && String(cached[0].Mode) === "gemini") {
        const ageMs = Date.now() - new Date(cached[0].UpdatedAt).getTime();
        const allowRefresh = refresh && (isCronAuth || ageMs > 60_000);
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
  let homeElo: number | null = null;
  let awayElo: number | null = null;
  let leagueBaseline: any = null;
  let coaches: string[] = [];
  if (sql) {
    try {
      const hKey = `${m.sport}|${String(m.home.name).trim()}`;
      const aKey = `${m.sport}|${String(m.away.name).trim()}`;
      const lKey = `${m.sport}|${String(m.league).trim()}`;
      const [eRows, bRows, mcRows] = await Promise.all([
        sql`SELECT "Key","Elo" FROM team_elo WHERE "Key" IN (${hKey}, ${aKey})`,
        sql`SELECT "AvgTotal","Over25Pct","BttsPct","Games" FROM league_baselines WHERE "Key" = ${lKey} LIMIT 1`,
        sql`SELECT "PayloadJson" FROM team_stats_cache WHERE "Key" = ${`mc:${matchId}`} LIMIT 1`
      ]);
      for (const er of eRows) {
        if (String(er.Key) === hKey) homeElo = Number(er.Elo);
        if (String(er.Key) === aKey) awayElo = Number(er.Elo);
      }
      if (bRows.length > 0) {
        leagueBaseline = {
          games: Number(bRows[0].Games),
          avgTotal: Number(bRows[0].AvgTotal),
          ...(m.sport === "football" ? { over25Pct: Number(bRows[0].Over25Pct), bttsPct: Number(bRows[0].BttsPct) } : {})
        };
      }
      if (mcRows.length > 0) {
        const mc = JSON.parse(String(mcRows[0].PayloadJson));
        coaches = (mc?.lineups ?? []).map((l: any) => l?.coach ? `${l.team}: ${l.coach}` : "").filter(Boolean);
      }
    } catch { /* ignore */ }
  }
  let result: any = null;
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const refInfo = m.referee && !m.referee.isEstimated
        ? {
            name: m.referee.name,
            statsVerified: !m.referee.statsEstimated,
            yellowPerGame: m.referee.yellowPerGame,
            redPerGame: m.referee.redPerGame,
            foulsPerGame: m.referee.foulsPerGame,
            penaltiesPerGame: m.referee.penaltiesPerGame,
            strictness: m.referee.strictness
          }
        : "Unassigned / TBA";
      const payloadObj = {
        match: `${m.home.name} vs ${m.away.name}`,
        sport: m.sport, league: m.league, country: m.country, tier: m.tier, status: m.status,
        bestPick: p.bestPick,
        expectedHome: p.expectedHome, expectedAway: p.expectedAway,
        elo: homeElo !== null && awayElo !== null ? { home: homeElo, away: awayElo, diff: Math.round((homeElo - awayElo) * 10) / 10 } : null,
        leagueBaseline,
        homeLast5: m.home.last5?.map((g: any) => `${g.date} ${g.venue} ${g.opponent} ${g.score} (${g.result})`) ?? m.home.form,
        awayLast5: m.away.last5?.map((g: any) => `${g.date} ${g.venue} ${g.opponent} ${g.score} (${g.result})`) ?? m.away.form,
        homeDiscipline: { yellowAvg: m.home.yellowAvg, redAvg: m.home.redAvg, foulsAvg: m.home.foulsAvg },
        awayDiscipline: { yellowAvg: m.away.yellowAvg, redAvg: m.away.redAvg, foulsAvg: m.away.foulsAvg },
        referee: refInfo,
        coaches: coaches.length > 0 ? coaches : "TBA",
        h2h: (m.h2h ?? []).slice(0, 4),
        marketOdds: mo ?? null,
        injuries
      };
      const isLive = m.status === "live";
      const prompt = isEl
        ? `Είσαι κορυφαίος επαγγελματίας αναλυτής στοιχήματος του EdgePulse. ΜΗΝ αλλάξεις τα μαθηματικά και ΜΗΝ επινοήσεις στατιστικά ή δηλώσεις που δεν γνωρίζεις. Εξέτασε αναλυτικά:
1) Απουσίες/τραυματισμούς βασικών παικτών (injuries)
2) Κρισιμότητα αγώνα / κατηγορία (tier, βαθμολογικό κίνητρο, κύπελλο/φιλικό)
3) Αν πρόκειται για ντέρμπι/μεγάλη αντιπαλότητα (αυξημένα φάουλ, κάρτες, νευρικότητα, κίνδυνος κόκκινης)
4) Προπονητές & τακτική φιλοσοφία (επιθετικό vs αμυντικό στυλ, pressing — αν είναι γνωστοί οι coaches)
5) Προφίλ διαιτητή (αυστηρός/επιεικής, κάρτες/φάουλ/πέναλτι — ΜΟΝΟ αν statsVerified=true)
6) Περίεργα συμβάντα στα τελευταία ματς (διακυμάνσεις σκορ, αστάθεια, σκληρό παιχνίδι) & αξία αγοράς (+EV, steam moves)
${isLive ? "ΠΡΟΣΟΧΗ: Ο αγώνας είναι ήδη LIVE — ΜΗΝ γράψεις 'Περίμενε ενδεκάδες'!" : ""}
Επέστρεψε αυστηρά έγκυρο JSON: tag ('High Value'|'Solid'|'Trap Game'|'Skip'), confidenceAdjust (-10..10), summary (3-4 περιεκτικές προτάσεις στα ελληνικά), bullets (4-6 σύντομα bullets), risks (2-3 συγκεκριμένοι κίνδυνοι), verdict (${isLive ? "'Live παρακολούθηση'|'Προσοχή'|'Skip'" : "'Παίζεται'|'Περίμενε ενδεκάδες'|'Skip'"}).\n\n${JSON.stringify(payloadObj)}`
        : `You are EdgePulse's sharp betting analyst. Do NOT alter model math or invent stats/quotes. Evaluate: (1) key injuries, (2) match stakes/tier, (3) derby intensity (cards/fouls/red risk), (4) coach tactical style (attacking vs defensive if known), (5) referee strictness (only if statsVerified=true), (6) recent match anomalies & market value. ${isLive ? "NOTE: Match is LIVE — do NOT say 'Wait for lineups'!" : ""} Return strict JSON: tag ('High Value'|'Solid'|'Trap Game'|'Skip'), confidenceAdjust (-10..10), summary (3-4 sentences), bullets (4-6), risks (2-3), verdict (${isLive ? "'Live watch'|'Caution'|'Skip'" : "'Play'|'Wait for lineups'|'Skip'"}).\n\n${JSON.stringify(payloadObj)}`;

      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(geminiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.25 } }),
        signal: AbortSignal.timeout(20000)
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
    const hasLast5 = (m.home.last5?.length ?? 0) > 0 || (m.away.last5?.length ?? 0) > 0 || (m.home.form?.length ?? 0) > 0 || (m.away.form?.length ?? 0) > 0;
    const isLive = m.status === "live";
    const isFin = m.status === "finished";
    const bullets: string[] = [];
    const risks: string[] = [];
    if (hasLast5) bullets.push(isEl ? `Φόρμα (Last-5): ${m.home.shortName} [${(m.home.form ?? []).join("")}] vs ${m.away.shortName} [${(m.away.form ?? []).join("")}].` : `Form (Last-5): ${m.home.shortName} [${(m.home.form ?? []).join("")}] vs ${m.away.shortName} [${(m.away.form ?? []).join("")}].`);
    if (homeElo !== null && awayElo !== null) bullets.push(isEl ? `Elo Rating: ${m.home.shortName} ${homeElo} vs ${m.away.shortName} ${awayElo} (Δ ${homeElo - awayElo >= 0 ? "+" : ""}${Math.round((homeElo - awayElo) * 10) / 10}).` : `Elo: ${m.home.shortName} ${homeElo} vs ${m.away.shortName} ${awayElo}.`);
    if (mo?.bestValuePct >= 4) bullets.push(isEl ? `Θετικό +EV: +${mo.bestValuePct}% (${mo.bestValueSide}).` : `Positive +EV: +${mo.bestValuePct}% (${mo.bestValueSide}).`);
    if (mo?.sharpEdgePct >= 2 && mo?.sharpBook) bullets.push(isEl ? `No-Vig Edge vs ${mo.sharpBook}: +${mo.sharpEdgePct}% (${mo.sharpEdgeSide}).` : `No-Vig Edge vs ${mo.sharpBook}: +${mo.sharpEdgePct}% (${mo.sharpEdgeSide}).`);
    if (injuries.length > 0) bullets.push(isEl ? `Απουσίες (${injuries.length}): ${injuries.slice(0, 3).join(" • ")}.` : `Absences (${injuries.length}): ${injuries.slice(0, 3).join(" • ")}.`);
    if (!hasLast5) risks.push(isEl ? "Λείπουν ακόμα πραγματικά Last-5 στατιστικά." : "Real Last-5 stats are not available yet.");
    if (risks.length === 0) risks.push(isEl ? "Φυσιολογική διακύμανση — τήρησε bankroll management." : "Normal variance — use bankroll management.");
    const tag = !hasLast5 && !mo ? "Skip" : (mo?.bestValuePct >= 6 || mo?.sharpEdgePct >= 3) ? "High Value" : p.bestPick?.confidence >= 65 ? "Solid" : "Trap Game";
    const verdict = tag === "Skip"
      ? "Skip"
      : isLive
        ? (isEl ? "Live παρακολούθηση" : "Live watch")
        : isFin
          ? (isEl ? "Ολοκληρώθηκε" : "Finished")
          : tag === "Trap Game"
            ? (isEl ? "Περίμενε ενδεκάδες" : "Wait for lineups")
            : (isEl ? "Παίζεται" : "Play");
    result = {
      matchId, mode: "rules", tag, confidenceAdjust: hasLast5 ? 0 : -6,
      summary: isEl
        ? `${isLive && m.score ? `Live (${m.minute ?? "LIVE"}): ${m.score.home}-${m.score.away}. ` : ""}Αξιολόγηση για «${p.bestPick?.label}» (${p.bestPick?.confidence}%, fair @${Number(p.bestPick?.fairOdd ?? 0).toFixed(2)}) με xG ${p.expectedHome} - ${p.expectedAway}.`
        : `${isLive && m.score ? `Live (${m.minute ?? "LIVE"}): ${m.score.home}-${m.score.away}. ` : ""}Assessment for ${p.bestPick?.label} (${p.bestPick?.confidence}%, fair @${Number(p.bestPick?.fairOdd ?? 0).toFixed(2)}).`,
      bullets, risks, injuries,
      verdict,
      updatedAt: new Date().toISOString(), cached: false
    };
  }

  // Only cache REAL Gemini Flash analyses — never poison cache with transient rules fallbacks!
  if (sql && result.mode === "gemini") {
    try {
      await sql`INSERT INTO ai_analyses ("MatchId", "Lang", "Mode", "PayloadJson", "UpdatedAt")
        VALUES (${matchId}, ${lang}, ${result.mode}, ${JSON.stringify(result)}, now())
        ON CONFLICT ("MatchId", "Lang") DO UPDATE SET "Mode" = EXCLUDED."Mode", "PayloadJson" = EXCLUDED."PayloadJson", "UpdatedAt" = now()`;
    } catch { /* ignore */ }
  }

  return res.status(200).json(result);
}
