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
  const question = String(req.query?.q ?? "").trim().slice(0, 200);

  const sql = getSql();
  const cronSecret = process.env.CRON_SECRET;
  const isCronAuth = Boolean(cronSecret && String(req.headers?.authorization ?? "") === `Bearer ${cronSecret}`);
  if (sql && !question) {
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
  let liveTeamStats: any[] = [];
  let liveSubs: any[] = [];
  let keyPlayers: any[] = [];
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
        liveTeamStats = (mc?.teamStats ?? []).slice(0, 14);
        liveSubs = (mc?.substitutions ?? []).slice(0, 12);
        keyPlayers = (mc?.players ?? []).slice(0, 12);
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
        liveScore: m.score ?? null,
        liveMinute: m.minute ?? null,
        liveTeamStats: liveTeamStats.length > 0 ? liveTeamStats : undefined,
        liveSubstitutions: liveSubs.length > 0 ? liveSubs : undefined,
        keyPlayers: keyPlayers.length > 0 ? keyPlayers : undefined,
        h2h: (m.h2h ?? []).slice(0, 4),
        marketOdds: mo ?? null,
        injuries
      };
      const isLive = m.status === "live";
      const prompt = question
        ? (isEl
            ? `Είσαι επαγγελματίας αναλυτής στοιχήματος του EdgePulse. Απάντησε ΑΠΕΥΘΕΙΑΣ και ΣΥΝΤΟΜΑ (2-4 προτάσεις σε συνεχόμενο κειμενάκι, ΟΧΙ bullets) στην ερώτηση του χρήστη: "${question}". Βάσισε την απάντηση στα live δεδομένα του JSON (φόρμα, απουσίες, παίκτες/επιρρέπεια σε φάουλ-κάρτες-λάθη, Elo, διαιτητή, live stats, προπονητές, αγορά). Επέστρεψε ΜΟΝΟ JSON: {"tag":"Solid","confidenceAdjust":0,"stakeMultiplier":1,"summary":"άμεση απάντηση στην ερώτηση","bullets":[],"risks":[],"verdict":"Απάντηση"}.\n\n${JSON.stringify(payloadObj)}`
            : `You are EdgePulse's sharp betting analyst. Answer DIRECTLY and concisely (2-4 flowing sentences, NO bullets) the user question: "${question}" using the match JSON. Return ONLY JSON: {"tag":"Solid","confidenceAdjust":0,"stakeMultiplier":1,"summary":"direct answer","bullets":[],"risks":[],"verdict":"Answer"}.\n\n${JSON.stringify(payloadObj)}`)
        : isEl
        ? `Είσαι κορυφαίος επαγγελματίας αναλυτής στοιχήματος του EdgePulse. ΜΗΝ αλλάξεις τα μαθηματικά. Εξέτασε αναλυτικά:
1) Απουσίες/τραυματισμούς βασικών παικτών (injuries) & αν υπάρχουν παίκτες με προδιάθεση σε φάουλ, κάρτες ή λάθη (keyPlayers / discipline)
2) Κρισιμότητα αγώνα / κατηγορία (tier, βαθμολογικό κίνητρο, κύπελλο/φιλικό)
3) Αν πρόκειται για ντέρμπι/μεγάλη αντιπαλότητα (αυξημένα φάουλ, κάρτες, νευρικότητα, κίνδυνος κόκκινης)
4) Προπονητές & τακτική φιλοσοφία (επιθετικό vs αμυντικό στυλ, pressing)
5) Προφίλ διαιτητή (αυστηρός/επιεικής, κάρτες/φάουλ/πέναλτι — ΜΟΝΟ αν statsVerified=true)
6) Περίεργα συμβάντα στα τελευταία ματς & αξία αγοράς (+EV, steam moves)
${isLive ? "7) LIVE ΕΞΕΛΙΞΗ: Ο αγώνας είναι ήδη LIVE! Ανάλυσε το σκορ, το λεπτό, τα live στατιστικά (σουτ/κατοχή/κόρνερ/κάρτες), τις αλλαγές και εκτίμησε ΤΙ ΕΙΝΑΙ ΠΙΟ ΠΙΘΑΝΟ ΝΑ ΓΙΝΕΙ ΣΤΗ ΣΥΝΕΧΕΙΑ! ΜΗΝ γράψεις 'Περίμενε ενδεκάδες'!" : ""}
Επέστρεψε ΜΟΝΟ έγκυρο JSON (χωρίς markdown fences) με ΕΝΑ καλογραμμένο, συνεχόμενο κειμενάκι (ΟΧΙ bullets — βάλε bullets: []): {"tag":"High Value|Solid|Trap Game|Skip","confidenceAdjust":0,"stakeMultiplier":1.0,"summary":"4-6 περιεκτικές προτάσεις σε ρέουσα παράγραφο στα ελληνικά","bullets":[],"risks":["1-2 σύντομοι κίνδυνοι"],"verdict":"${isLive ? "Live παρακολούθηση|Προσοχή|Skip" : "Παίζεται|Περίμενε ενδεκάδες|Skip"}"}.\n\n${JSON.stringify(payloadObj)}`
        : `You are EdgePulse's sharp betting analyst. Do NOT alter model math. Evaluate: (1) injuries & players prone to fouls/cards/errors, (2) stakes/tier, (3) derby intensity, (4) coach tactical style, (5) referee strictness (only if statsVerified=true), (6) recent anomalies & market value. ${isLive ? "(7) LIVE EVOLUTION: Analyze current score, minute, live stats/subs & what is most likely to happen next! Do NOT say 'Wait for lineups'!" : ""} Return ONLY strict JSON (flowing prose NOT bullets — set bullets: []): {"tag":"High Value|Solid|Trap Game|Skip","confidenceAdjust":0,"stakeMultiplier":1.0,"summary":"4-6 flowing sentences","bullets":[],"risks":["1-2 concise risks"],"verdict":"${isLive ? "Live watch|Caution|Skip" : "Play|Wait for lineups|Skip"}"}.\n\n${JSON.stringify(payloadObj)}`;

      const callGeminiModel = async (model: string) => {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.25 } }),
          signal: AbortSignal.timeout(18000)
        });
        if (!r.ok) {
          console.error(`Gemini (${model}) HTTP ${r.status}`);
          return null;
        }
        const doc = await r.json();
        const rawText = String(doc?.candidates?.[0]?.content?.parts?.[0]?.text ?? "").trim();
        if (!rawText) {
          console.error(`Gemini (${model}) empty text`);
          return null;
        }
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          console.error(`Gemini (${model}) non-JSON output`);
          return null;
        }
        const parsed = JSON.parse(jsonMatch[0]);
        const mult = Number(parsed.stakeMultiplier);
        const stakeMultiplier = Number.isFinite(mult) ? Math.max(0.25, Math.min(1.5, Math.round(mult * 4) / 4)) : 1;
        return {
          matchId, mode: "gemini", model, tag: parsed.tag ?? "Solid",
          confidenceAdjust: Math.max(-10, Math.min(10, Number(parsed.confidenceAdjust ?? 0))),
          stakeMultiplier,
          summary: String(parsed.summary ?? ""),
          bullets: [],
          risks: Array.isArray(parsed.risks) ? parsed.risks : [],
          injuries, verdict: String(parsed.verdict ?? (isLive ? (isEl ? "Live παρακολούθηση" : "Live watch") : (isEl ? "Παίζεται" : "Play"))),
          updatedAt: new Date().toISOString(), cached: false
        };
      };

      // Avoid google_search grounding first (hits HTTP 429 on free tier). Rotate across fast Gemini models instead!
      result = (await callGeminiModel("gemini-2.5-flash").catch(() => null))
        ?? (await callGeminiModel("gemini-2.0-flash").catch(() => null))
        ?? (await callGeminiModel("gemini-flash-latest").catch(() => null));
    } catch { /* fallback to rules */ }
  }

  if (!result && question) {
    return res.status(200).json({
      matchId, mode: "unavailable", tag: "Skip", confidenceAdjust: 0, stakeMultiplier: 1,
      summary: isEl
        ? "Το Gemini AI δεν μπόρεσε να απαντήσει αυτή τη στιγμή (προσωρινό rate limit/429). Δοκίμασε ξανά σε 1 λεπτό."
        : "Gemini AI is temporarily unavailable (rate limit/429). Please retry in a minute.",
      bullets: [], risks: [], injuries, verdict: "Retry",
      updatedAt: new Date().toISOString(), cached: false
    });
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
    const partsEl: string[] = [];
    if (isLive && m.score) partsEl.push(`Ο αγώνας βρίσκεται live (${m.minute ?? "LIVE"}) με σκορ ${m.score.home}-${m.score.away}.`);
    partsEl.push(`Η βασική πρόταση του μοντέλου είναι «${p.bestPick?.label}» (${p.bestPick?.confidence}%, fair @${Number(p.bestPick?.fairOdd ?? 0).toFixed(2)}) με προβλεπόμενα xG ${p.expectedHome} - ${p.expectedAway}.`);
    if (hasLast5) partsEl.push(`Η πρόσφατη φόρμα (Last-5) είναι ${m.home.shortName} [${(m.home.form ?? []).join("")}] έναντι ${m.away.shortName} [${(m.away.form ?? []).join("")}].`);
    if (homeElo !== null && awayElo !== null) partsEl.push(`Το Elo Rating δείχνει ${m.home.shortName} ${homeElo} έναντι ${m.away.shortName} ${awayElo} (διαφορά ${homeElo - awayElo >= 0 ? "+" : ""}${Math.round((homeElo - awayElo) * 10) / 10}).`);
    if (injuries.length > 0) partsEl.push(`Καταγράφονται ${injuries.length} απουσίες (μεταξύ άλλων: ${injuries.slice(0, 3).join(", ")}).`);
    if (mo?.bestValuePct >= 4) partsEl.push(`Εντοπίζεται θετικό value +${mo.bestValuePct}% στην επιλογή ${mo.bestValueSide}.`);
    result = {
      matchId, mode: "rules", tag, confidenceAdjust: hasLast5 ? 0 : -6,
      summary: isEl ? partsEl.join(" ") : `${isLive && m.score ? `Live (${m.minute ?? "LIVE"}): ${m.score.home}-${m.score.away}. ` : ""}Model pick: ${p.bestPick?.label} (${p.bestPick?.confidence}%, fair @${Number(p.bestPick?.fairOdd ?? 0).toFixed(2)}). ${bullets.join(" ")}`,
      bullets: [],
      risks, injuries,
      verdict,
      updatedAt: new Date().toISOString(), cached: false
    };
  }

  // Only cache REAL Gemini Flash analyses (not Q&A and never transient rules fallbacks!)
  if (sql && result.mode === "gemini" && !question) {
    try {
      await sql`INSERT INTO ai_analyses ("MatchId", "Lang", "Mode", "PayloadJson", "UpdatedAt")
        VALUES (${matchId}, ${lang}, ${result.mode}, ${JSON.stringify(result)}, now())
        ON CONFLICT ("MatchId", "Lang") DO UPDATE SET "Mode" = EXCLUDED."Mode", "PayloadJson" = EXCLUDED."PayloadJson", "UpdatedAt" = now()`;
    } catch { /* ignore */ }
  }

  return res.status(200).json(result);
}
