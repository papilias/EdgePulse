/* eslint-disable @typescript-eslint/no-explicit-any */
import { ensureTables, getSql } from "../_lib/db.js";

export default async function handler(req: any, res: any) {
  const isEl = String(req.query?.lang ?? "el").toLowerCase() !== "en";
  const lang = isEl ? "el" : "en";
  const refresh = String(req.query?.refresh ?? "false") === "true";
  const dateStr = String(req.query?.date ?? "");
  const cacheId = `__briefing_${dateStr || "latest"}`;
  const sql = getSql();
  const task = String(req.query?.task ?? "").toLowerCase();
  const cronSecret = process.env.CRON_SECRET;
  const isCronAuth = Boolean(cronSecret && String(req.headers?.authorization ?? "") === `Bearer ${cronSecret}`);

  // Task: Pre-warm Gemini AI analysis for the top GOLD PICK / highest-edge upcoming match (no new Vercel fn)
  if (task === "goldbrief") {
    if (!sql) return res.status(200).json({ ok: false, reason: "no_db" });
    const host = req.headers?.host;
    const proto = req.headers?.["x-forwarded-proto"] ?? "https";
    if (!host) return res.status(400).json({ ok: false });
    const slates = dateStr
      ? await sql`SELECT "PayloadJson" FROM daily_slates WHERE "Date" = ${dateStr} ORDER BY "UpdatedAt" DESC LIMIT 2`
      : await sql`SELECT "PayloadJson" FROM daily_slates ORDER BY "UpdatedAt" DESC LIMIT 2`;
    let bestId = "";
    let bestScore = -1;
    for (const r of slates) {
      try {
        const slate = JSON.parse(String(r.PayloadJson));
        for (const it of slate?.items ?? []) {
          const m = it?.match, p = it?.prediction, mo = it?.marketOdds;
          if (!m || !p || m.status !== "upcoming") continue;
          const sc = (mo?.sharpEdgePct ?? 0) * 3 + (mo?.bestValuePct ?? 0) * 2 + Number(p.bestPick?.confidence ?? 0);
          if (sc > bestScore) { bestScore = sc; bestId = String(m.id); }
        }
      } catch { /* ignore */ }
    }
    if (!bestId) return res.status(200).json({ ok: true, warmed: 0 });
    try {
      const r = await fetch(`${proto}://${host}/api/matches/${encodeURIComponent(bestId)}/ai-analysis?date=${encodeURIComponent(dateStr)}&lang=${lang}&refresh=true`, {
        method: "POST",
        headers: cronSecret ? { Authorization: `Bearer ${cronSecret}` } : undefined,
        signal: AbortSignal.timeout(15000)
      });
      return res.status(200).json({ ok: r.ok, warmed: 1, matchId: bestId });
    } catch {
      return res.status(200).json({ ok: false, matchId: bestId });
    }
  }

  // Task: Post-mortem review of recent lost high-confidence alerts via Gemini Flash (keeps Hobby 12-fn limit)
  if (task === "postmortem") {
    if (!sql) return res.status(200).json({ mode: "rules", headline: isEl ? "Χωρίς δεδομένα DB" : "No DB data", bullets: [], updatedAt: new Date().toISOString() });
    await ensureTables();
    const pmKey = "__postmortem_latest";
    if (!refresh) {
      const cached = await sql`SELECT "Mode", "PayloadJson", "UpdatedAt" FROM ai_analyses WHERE "MatchId" = ${pmKey} AND "Lang" = ${lang} LIMIT 1`;
      if (cached.length > 0 && String(cached[0].Mode) === "gemini" && Date.now() - new Date(cached[0].UpdatedAt).getTime() < 6 * 3600_000) {
        res.setHeader?.("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
        return res.status(200).json({ ...JSON.parse(String(cached[0].PayloadJson)), cached: true });
      }
    }
    const lost = await sql`SELECT "Matchup","League","AlertType","Pick","Odd","Confidence" FROM alerts_log WHERE "Status" = 'lost' ORDER BY "SettledAt" DESC NULLS LAST LIMIT 15`;
    if (lost.length === 0) {
      return res.status(200).json({
        mode: "rules",
        headline: isEl ? "Δεν υπάρχουν ακόμα χαμένα alerts για ανάλυση" : "No settled lost alerts yet",
        bullets: [],
        updatedAt: new Date().toISOString()
      });
    }
    let pmResult: any = null;
    const geminiKey = process.env.GEMINI_API_KEY;
    if (geminiKey) {
      try {
        const prompt = isEl
          ? `Είσαι quant αναλυτής του EdgePulse. Εξέτασε τα παρακάτω πρόσφατα χαμένα alerts και επέστρεψε αυστηρά JSON: {"headline":"1 πρόταση διάγνωσης","bullets":["3 σύντομα μαθήματα/βελτιώσεις μοντέλου"]}.\n\n${JSON.stringify(lost)}`
          : `You are EdgePulse's quant analyst. Review these recent lost alerts and return strict JSON: {"headline":"1 sentence diagnosis","bullets":["3 concise lessons/adjustments"]}.\n\n${JSON.stringify(lost)}`;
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
            pmResult = { mode: "gemini", headline: String(parsed.headline ?? ""), bullets: Array.isArray(parsed.bullets) ? parsed.bullets : [], updatedAt: new Date().toISOString() };
          }
        }
      } catch { /* fallback */ }
    }
    if (!pmResult) {
      pmResult = {
        mode: "rules",
        headline: isEl ? `Ανασκόπηση ${lost.length} πρόσφατων χαμένων alerts` : `Review of ${lost.length} recent lost alerts`,
        bullets: lost.slice(0, 3).map((x: any) => `${x.Matchup} (${x.League}): ${x.Pick} @${Number(x.Odd).toFixed(2)} (${x.Confidence}%)`),
        updatedAt: new Date().toISOString()
      };
    }
    if (pmResult.mode === "gemini") {
      try {
        await sql`INSERT INTO ai_analyses ("MatchId","Lang","Mode","PayloadJson","UpdatedAt")
          VALUES (${pmKey}, ${lang}, ${pmResult.mode}, ${JSON.stringify(pmResult)}, now())
          ON CONFLICT ("MatchId","Lang") DO UPDATE SET "Mode" = EXCLUDED."Mode", "PayloadJson" = EXCLUDED."PayloadJson", "UpdatedAt" = now()`;
      } catch { /* ignore */ }
    }
    return res.status(200).json(pmResult);
  }

  if (sql) {
    try {
      await ensureTables();
      const rows = await sql`SELECT "Mode", "PayloadJson", "UpdatedAt" FROM ai_analyses WHERE "MatchId" = ${cacheId} AND "Lang" = ${lang} LIMIT 1`;
      if (rows.length > 0 && String(rows[0].Mode) === "gemini") {
        const ageMs = Date.now() - new Date(rows[0].UpdatedAt).getTime();
        const allowRefresh = refresh && (isCronAuth || ageMs > 60_000);
        if (!allowRefresh && ageMs < 4 * 3600_000) {
          res.setHeader?.("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
          return res.status(200).json({ ...JSON.parse(String(rows[0].PayloadJson)), cached: true });
        }
      }
    } catch { /* ignore */ }
  }

  let topItems: any[] = [];
  if (sql) {
    const slates = dateStr
      ? await sql`SELECT "PayloadJson" FROM daily_slates WHERE "Date" = ${dateStr} ORDER BY "UpdatedAt" DESC LIMIT 2`
      : await sql`SELECT "PayloadJson" FROM daily_slates ORDER BY "UpdatedAt" DESC LIMIT 2`;
    for (const r of slates) {
      try {
        const slate = JSON.parse(String(r.PayloadJson));
        for (const it of slate?.items ?? []) {
          const m = it?.match, p = it?.prediction, mo = it?.marketOdds;
          if (!m || !p || m.status === "finished") continue;
          const hasReal = m.sport !== "football" || (m.home?.last5?.length ?? 0) > 0 || (m.away?.last5?.length ?? 0) > 0 || Boolean(mo);
          if (!hasReal) continue;
          topItems.push({
            match: `${m.home?.name} vs ${m.away?.name}`,
            league: m.league,
            time: m.time,
            pick: p.bestPick?.label,
            conf: p.bestPick?.confidence,
            fairOdd: p.bestPick?.fairOdd,
            ev: mo?.bestValuePct ?? null,
            sharp: mo?.sharpEdgePct ?? null,
            drop: Math.max(mo?.homeDropPct ?? 0, mo?.awayDropPct ?? 0) || null
          });
        }
      } catch { /* ignore */ }
    }
  }

  topItems = topItems
    .sort((a, b) => ((b.ev ?? 0) * 2 + (b.sharp ?? 0) * 3 + b.conf) - ((a.ev ?? 0) * 2 + (a.sharp ?? 0) * 3 + a.conf))
    .slice(0, 8);

  if (topItems.length === 0) {
    return res.status(200).json({
      mode: "rules",
      headline: isEl ? "Δεν βρέθηκαν ακόμα αγώνες με πλήρη δεδομένα" : "No matches with full data yet",
      bullets: [],
      updatedAt: new Date().toISOString(),
      cached: false
    });
  }

  let result: any = null;
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const prompt = isEl
        ? `Είσαι επαγγελματίας αναλυτής στοιχήματος του EdgePulse. Βάσει ΜΟΝΟ των παρακάτω αγώνων JSON, γράψε ένα σύντομο ημερήσιο briefing σε αυστηρά έγκυρο JSON: {"headline": "1 πρόταση τίτλος", "bullets": ["3-5 σύντομα bullets με τις πιο δυνατές επιλογές, +EV/Sharp/πτώση απόδοσης και λόγο προσοχής"]}.\n\n${JSON.stringify(topItems)}`
        : `You are EdgePulse's sharp betting analyst. Using ONLY the JSON matches below, return strict JSON: {"headline": "1 sentence headline", "bullets": ["3-5 concise bullets with strongest picks, +EV/Sharp/drops and caveats"]}.\n\n${JSON.stringify(topItems)}`;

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
            mode: "gemini",
            headline: String(parsed.headline ?? ""),
            bullets: Array.isArray(parsed.bullets) ? parsed.bullets : [],
            updatedAt: new Date().toISOString(),
            cached: false
          };
        }
      }
    } catch { /* fallback to rules */ }
  }

  if (!result) {
    result = {
      mode: "rules",
      headline: isEl ? `Top ${Math.min(5, topItems.length)} επιλογές ημέρας βάσει μοντέλου & αγοράς` : `Top ${Math.min(5, topItems.length)} daily picks by model & market`,
      bullets: topItems.slice(0, 5).map((x) =>
        `${x.match} (${x.time}): ${x.pick} — ${x.conf}% (@${Number(x.fairOdd).toFixed(2)})${x.ev ? ` • +${x.ev}% EV` : ""}${x.sharp ? ` • Sharp +${x.sharp}%` : ""}`
      ),
      updatedAt: new Date().toISOString(),
      cached: false
    };
  }

  // Only cache REAL Gemini Flash briefings — never cache transient rules fallbacks!
  if (sql && result.mode === "gemini") {
    try {
      await sql`INSERT INTO ai_analyses ("MatchId","Lang","Mode","PayloadJson","UpdatedAt")
        VALUES (${cacheId}, ${lang}, ${result.mode}, ${JSON.stringify(result)}, now())
        ON CONFLICT ("MatchId","Lang") DO UPDATE SET "Mode" = EXCLUDED."Mode", "PayloadJson" = EXCLUDED."PayloadJson", "UpdatedAt" = now()`;
    } catch { /* ignore */ }
  }

  return res.status(200).json(result);
}
