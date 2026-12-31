import { useMemo } from "react";
import type { Lang, MatchWithPredictionDto } from "../types";

export function TrendsView({
  items,
  lang,
  onOpen
}: {
  items: MatchWithPredictionDto[];
  lang: Lang;
  onOpen: (matchId: string) => void;
}) {
  const isEl = lang === "el";

  const streaks = useMemo(() => {
    const hot: { id: string; team: string; league: string; flag: string; tag: string; color: string }[] = [];
    const goals: typeof hot = [];
    const btts: typeof hot = [];
    const walls: typeof hot = [];
    const seen = new Set<string>();

    for (const { match: m } of items) {
      for (const t of [m.home, m.away]) {
        if (seen.has(t.name) || (t.last5?.length ?? 0) < 3) continue;
        seen.add(t.name);
        const wins = t.form.filter((r) => r === "W").length;
        if (wins >= 4) {
          hot.push({ id: m.id, team: t.name, league: m.league, flag: m.flag, tag: `${wins}/5 ${isEl ? "Νίκες" : "Wins"}`, color: "#34d399" });
        }
        if (m.sport === "football") {
          if (t.over25Pct >= 80) {
            goals.push({ id: m.id, team: t.name, league: m.league, flag: m.flag, tag: `${t.over25Pct}% Over 2.5`, color: "#fbbf24" });
          }
          if (t.bttsPct >= 80) {
            btts.push({ id: m.id, team: t.name, league: m.league, flag: m.flag, tag: `${t.bttsPct}% BTTS (GG)`, color: "#38bdf8" });
          }
          if (t.cleanSheetPct >= 60) {
            walls.push({ id: m.id, team: t.name, league: m.league, flag: m.flag, tag: `${t.cleanSheetPct}% Clean Sheet`, color: "#a78bfa" });
          }
        }
      }
    }
    return { hot, goals, btts, walls };
  }, [items, isEl]);

  const sections = [
    { title: isEl ? "Hot Streaks (4+/5 Νίκες)" : "Hot Streaks (4+/5 Wins)", data: streaks.hot },
    { title: isEl ? "Goal Machines (≥80% Over 2.5)" : "Goal Machines (≥80% Over 2.5)", data: streaks.goals },
    { title: isEl ? "BTTS Streaks (≥80% GG)" : "BTTS Streaks (≥80% GG)", data: streaks.btts },
    { title: isEl ? "Στεγανές Άμυνες (≥60% Clean Sheets)" : "Clean Sheet Walls (≥60%)", data: streaks.walls }
  ];

  const total = streaks.hot.length + streaks.goals.length + streaks.btts.length + streaks.walls.length;
  if (total === 0) {
    return (
      <div className="empty-state">
        {isEl
          ? "Δεν βρέθηκαν ακόμα έντονα streaks για τη σημερινή ημέρα (όσο γεμίζουν τα πραγματικά Last-5 στη βάση, θα εμφανίζονται εδώ αυτόματα)."
          : "No strong streaks detected yet for this slate."}
      </div>
    );
  }

  return (
    <div className="cards-grid">
      {sections.filter((s) => s.data.length > 0).map((sec) => (
        <div key={sec.title} className="panel" style={{ padding: 14 }}>
          <h4 className="panel-title">{sec.title} ({sec.data.length})</h4>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {sec.data.map((row) => (
              <button
                key={`${sec.title}-${row.team}`}
                type="button"
                onClick={() => onOpen(row.id)}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  background: "rgba(18,27,43,0.7)",
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: "8px 10px",
                  cursor: "pointer",
                  color: "var(--text)",
                  textAlign: "left"
                }}
              >
                <span>
                  <strong>{row.team}</strong>
                  <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>{row.flag} {row.league}</div>
                </span>
                <span className="card-chip" style={{ color: row.color, borderColor: row.color }}>{row.tag}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
