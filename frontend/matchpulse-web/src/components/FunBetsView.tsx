import { useMemo } from "react";
import type { Lang, MatchWithPredictionDto } from "../types";

interface FunPick {
  id: string;
  matchup: string;
  league: string;
  flag: string;
  pick: string;
  prob: number;
  fairOdd: number;
  reason: string;
  won: boolean | null;
}

function buildFunPick(entry: MatchWithPredictionDto, isEl: boolean): FunPick | null {
  const { match: m, prediction: p } = entry;
  const isFb = m.sport === "football";

  if (isFb) {
    // Only generate Fun Bets for football matches that actually have real Last-5 stats or real market odds
    const hasRealData = (m.home.last5?.length ?? 0) > 0 || (m.away.last5?.length ?? 0) > 0 || Boolean(entry.marketOdds);
    if (!hasRealData) return null;

    // Prefer high-odds Over 3.5 / BTTS / Exact Score variation based on xG
    const ts = p.topScores?.find((s) => s.score !== "1-1") ?? p.topScores?.[0];
    if (p.over35 >= 0.30 && p.over35 <= 0.48) {
      const fairOdd = Math.round((1 / p.over35) * 100) / 100;
      const won = m.status === "finished" && m.score ? m.score.home + m.score.away >= 4 : null;
      return {
        id: m.id, matchup: `${m.home.name} vs ${m.away.name}`, league: m.league, flag: m.flag,
        pick: "Over 3.5 Goals", prob: Math.round(p.over35 * 1000) / 10, fairOdd,
        reason: isEl ? `Ρίσκο υψηλού ρυθμού (xG ${p.expectedTotal})` : `High-tempo risk pick (xG ${p.expectedTotal})`,
        won
      };
    }
    if (ts && ts.p >= 0.08 && ts.p <= 0.22) {
      const fairOdd = Math.round((1 / ts.p) * 100) / 100;
      const won = m.status === "finished" && m.score ? `${m.score.home}-${m.score.away}` === ts.score : null;
      return {
        id: m.id, matchup: `${m.home.name} vs ${m.away.name}`, league: m.league, flag: m.flag,
        pick: isEl ? `Ακριβές Σκορ ${ts.score}` : `Exact Score ${ts.score}`,
        prob: Math.round(ts.p * 1000) / 10, fairOdd,
        reason: isEl ? "Πιθανό ακριβές σκορ υψηλής απόδοσης (Fun Bet)" : "High-odds Poisson exact score (fun bet)",
        won
      };
    }
  } else {
    // Basketball: underdog Moneyline when >= 30%
    const dogIsHome = p.homeProb < p.awayProb;
    const dogProb = dogIsHome ? p.homeProb : p.awayProb;
    if (dogProb >= 0.28 && dogProb <= 0.42) {
      const dogTeam = dogIsHome ? m.home.name : m.away.name;
      const fairOdd = Math.round((1 / dogProb) * 100) / 100;
      const won = m.status === "finished" && m.score
        ? (dogIsHome ? m.score.home > m.score.away : m.score.away > m.score.home)
        : null;
      return {
        id: m.id, matchup: `${m.home.name} vs ${m.away.name}`, league: m.league, flag: m.flag,
        pick: isEl ? `Έκπληξη: ${dogTeam}` : `Upset: ${dogTeam}`,
        prob: Math.round(dogProb * 1000) / 10, fairOdd,
        reason: isEl ? "Αουτσάιντερ με καλές πιθανότητες έκπληξης" : "Value underdog upset angle",
        won
      };
    }
  }
  return null;
}

export function FunBetsView({
  items,
  lang,
  onOpen
}: {
  items: MatchWithPredictionDto[];
  lang: Lang;
  onOpen: (matchId: string) => void;
}) {
  const isEl = lang === "el";
  const picks = useMemo(() => items.map((e) => buildFunPick(e, isEl)).filter((x): x is FunPick => x !== null), [items, isEl]);
  const settled = picks.filter((p) => p.won !== null);
  const hits = settled.filter((p) => p.won === true).length;
  const pct = settled.length > 0 ? Math.round((hits / settled.length) * 1000) / 10 : 0;

  if (picks.length === 0) {
    return <div className="empty-state">{isEl ? "Δεν υπάρχουν διαθέσιμα Fun Bets σήμερα." : "No fun bets available today."}</div>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section className="kpi-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
        <div className="kpi-card">
          <div className="kpi-label">{isEl ? "Σύνολο Fun Bets" : "Total Fun Bets"}</div>
          <div className="kpi-value">{picks.length}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{isEl ? "Ξεχωριστό Hit-Rate Fun Bets" : "Separate Fun Bet Hit Rate"}</div>
          <div className="kpi-value" style={{ color: "#fbbf24" }}>{settled.length > 0 ? `${pct}% (${hits}/${settled.length})` : "—"}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{isEl ? "Σημείωση" : "Note"}</div>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>
            {isEl ? "Δεν μετράνε στο κύριο Hit-Rate & CLV." : "Excluded from main Hit-Rate & CLV."}
          </div>
        </div>
      </section>

      <div className="cards-grid">
        {picks.map((fp) => (
          <div
            key={fp.id}
            className="pick-card"
            onClick={() => onOpen(fp.id)}
            style={
              fp.won === true
                ? { borderColor: "#34d399" }
                : fp.won === false
                  ? { borderColor: "#f87171" }
                  : undefined
            }
          >
            <div className="pick-card-top">
              <span className="sport-chip">{fp.flag} {fp.league}</span>
              <span className="pick-conf" style={{ color: fp.won === true ? "#34d399" : fp.won === false ? "#f87171" : "#fbbf24" }}>
                {fp.won === true ? "✓ HIT" : fp.won === false ? "✗ MISS" : `@${fp.fairOdd.toFixed(2)} • ${fp.prob}%`}
              </span>
            </div>
            <div className="pick-card-match">{fp.matchup}</div>
            <div className="pick-badge" style={{ borderColor: "rgba(251,191,36,0.5)", color: "#fbbf24" }}>{fp.pick}</div>
            <p className="pick-card-reason">{fp.reason}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
