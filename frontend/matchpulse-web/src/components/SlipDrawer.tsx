import { useState } from "react";
import { placeBet } from "../api";
import { t } from "../i18n";
import type { Lang, SlipItem } from "../types";

interface Props {
  items: SlipItem[];
  lang: Lang;
  onRemove: (id: string) => void;
  onClear: () => void;
  onClose: () => void;
}

export function SlipDrawer({ items, lang, onRemove, onClear, onClose }: Props) {
  const [bankroll, setBankroll] = useState(500);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [savingId, setSavingId] = useState<string | null>(null);

  async function logSingleBet(s: SlipItem, stakeAmt: number) {
    setSavingId(s.id);
    try {
      await placeBet({ matchId: s.id, matchup: s.matchup, league: s.league, pick: s.pick, odd: s.fairOdd, stake: Math.max(1, stakeAmt) });
      setSavedIds((prev) => new Set(prev).add(s.id));
    } finally {
      setSavingId(null);
    }
  }
  const combined = items.reduce((acc, s) => acc * s.fairOdd, 1);
  const winProb = items.reduce((acc, s) => acc * (s.confidence / 100), 1);
  const avgConf = items.length ? Math.round(items.reduce((acc, s) => acc + s.confidence, 0) / items.length) : 0;

  // Quarter-Kelly stake recommendation (safe bankroll sizing)
  const b = Math.max(0.01, combined - 1);
  const rawKelly = items.length > 0 ? Math.max(0, (winProb * b - (1 - winProb)) / b) : 0;
  const stakePct = Math.min(5, Math.max(0.5, rawKelly * 25)); // 25% Kelly capped at 5%
  const suggestedStake = Math.round(bankroll * (stakePct / 100));
  const potentialReturn = Math.round(suggestedStake * combined);

  // Instant Slip Risk Analyzer
  const leagueCounts = new Map<string, number>();
  for (const s of items) leagueCounts.set(s.league, (leagueCounts.get(s.league) ?? 0) + 1);
  const maxSameLeague = Math.max(0, ...leagueCounts.values());
  const riskWarnings: string[] = [];
  if (items.length >= 4) {
    riskWarnings.push(lang === "el" ? `Μεγάλο παρολί (${items.length} επιλογές) — αυξημένη διακύμανση.` : `Large parlay (${items.length} legs) — high variance.`);
  }
  if (maxSameLeague >= 3) {
    riskWarnings.push(lang === "el" ? `Συγκέντρωση (${maxSameLeague} ματς στην ίδια λίγκα) — πιθανό correlation risk.` : `League concentration (${maxSameLeague} legs in same league).`);
  }
  if (combined >= 8) {
    riskWarnings.push(lang === "el" ? `Πολύ υψηλή συνολική απόδοση (@${combined.toFixed(2)}) — κράτα μικρό stake.` : `High combined odds (@${combined.toFixed(2)}) — keep stake small.`);
  }
  const riskLevel = riskWarnings.length >= 2 ? "high" : riskWarnings.length === 1 ? "mid" : "low";
  const riskColor = riskLevel === "high" ? "#f87171" : riskLevel === "mid" ? "#fbbf24" : "#34d399";
  const riskLabel = lang === "el"
    ? (riskLevel === "high" ? "Υψηλό Ρίσκο" : riskLevel === "mid" ? "Μέτριο Ρίσκο" : "Ελεγχόμενο Ρίσκο")
    : (riskLevel === "high" ? "High Risk" : riskLevel === "mid" ? "Medium Risk" : "Controlled Risk");

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside className="slip-drawer" role="dialog" aria-modal="true">
        <div className="slip-header">
          <h3>{t(lang, "slipTitle")}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="slip-body">
          {items.length === 0 ? (
            <div className="empty-state" style={{ padding: "36px 16px" }}>{t(lang, "slipEmpty")}</div>
          ) : (
            items.map((s) => (
              <div key={s.id} className="slip-item">
                <div className="slip-item-top">
                  <span>{s.matchup}</span>
                  <button className="icon-btn" style={{ width: 24, height: 24, fontSize: 13 }} onClick={() => onRemove(s.id)}>×</button>
                </div>
                <div className="slip-item-sub">{s.league} • Ref: {s.refNote}</div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6, gap: 6 }}>
                  <span className="pick-badge high" style={{ padding: "3px 8px", fontSize: 11.5 }}>{s.pick}</span>
                  <span style={{ fontFamily: "var(--mono)", fontSize: 12 }}>@{s.fairOdd.toFixed(2)} • {s.confidence}%</span>
                  <button
                    className="ghost-btn btn-sm"
                    style={{ padding: "2px 8px", fontSize: 11 }}
                    disabled={savingId === s.id || savedIds.has(s.id)}
                    onClick={() => void logSingleBet(s, suggestedStake || 10)}
                  >
                    {savedIds.has(s.id) ? "✓" : savingId === s.id ? "..." : (lang === "el" ? "Καταχώρηση" : "Track")}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
        {items.length > 0 && (
          <div className="slip-footer">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, marginBottom: 8 }}>
              <span style={{ color: "var(--text-secondary)" }}>{lang === "el" ? "Κεφάλαιο (€)" : "Bankroll (€)"}</span>
              <input
                type="number"
                min={10}
                max={100000}
                value={bankroll}
                onChange={(e) => setBankroll(Math.max(10, Number(e.target.value) || 0))}
                style={{ width: 88, background: "var(--bg-input)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 6, padding: "3px 6px", fontFamily: "var(--mono)" }}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 5 }}>
              <span style={{ color: "var(--text-secondary)" }}>{t(lang, "slipCombined")}</span>
              <strong style={{ fontFamily: "var(--mono)", color: "var(--accent)" }}>@{combined.toFixed(2)}</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 5 }}>
              <span style={{ color: "var(--text-secondary)" }}>{lang === "el" ? "Συνολική Πιθανότητα" : "Combined Prob"}</span>
              <strong style={{ fontFamily: "var(--mono)" }}>{(winProb * 100).toFixed(1)}% ({avgConf}% avg)</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 5 }}>
              <span style={{ color: "var(--text-secondary)" }}>{lang === "el" ? "Προτεινόμενο Stake (¼ Kelly)" : "Suggested Stake (¼ Kelly)"}</span>
              <strong style={{ fontFamily: "var(--mono)", color: "var(--primary-glow)" }}>€{suggestedStake} ({stakePct.toFixed(1)}%)</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 10 }}>
              <span style={{ color: "var(--text-secondary)" }}>{lang === "el" ? "Πιθανή Επιστροφή" : "Potential Return"}</span>
              <strong style={{ fontFamily: "var(--mono)", color: "#34d399" }}>€{potentialReturn}</strong>
            </div>
            <div style={{ background: "var(--bg-input)", border: `1px solid ${riskColor}44`, borderRadius: 8, padding: "8px 10px", marginBottom: 10, fontSize: 11.5 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontWeight: 700, color: riskColor }}>
                <span>{lang === "el" ? "Έλεγχος Ρίσκου Δελτίου" : "Slip Risk Check"}</span>
                <span>{riskLabel}</span>
              </div>
              {riskWarnings.length > 0 ? (
                <ul style={{ margin: "6px 0 0 16px", padding: 0, color: "var(--text-secondary)", display: "grid", gap: 3 }}>
                  {riskWarnings.map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              ) : (
                <div style={{ color: "var(--text-secondary)", marginTop: 4 }}>
                  {lang === "el" ? "Καλή διασπορά λιγκών και λογικό εύρος αποδόσεων." : "Good league diversification and reasonable odds range."}
                </div>
              )}
            </div>
            <button className="ghost-btn" style={{ width: "100%", justifyContent: "center" }} onClick={onClear}>
              {t(lang, "slipClear")}
            </button>
          </div>
        )}
      </aside>
    </>
  );
}
