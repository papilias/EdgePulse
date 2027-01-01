import { useEffect, useState } from "react";
import { fetchHitRate } from "../api";
import type { HitRateDto, Lang } from "../types";

export function ProfitSimulator({ lang }: { lang: Lang }) {
  const isEl = lang === "el";
  const [hitRate, setHitRate] = useState<HitRateDto | null>(null);

  useEffect(() => {
    void fetchHitRate()
      .then((res) => setHitRate(res))
      .catch(() => setHitRate(null));
  }, []);

  if (!hitRate) {
    return (
      <div className="empty-state">
        {isEl ? "Φόρτωση πραγματικού Hit-Rate από τη βάση δεδομένων..." : "Loading real Hit-Rate from database..."}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <section className="kpi-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
        <div className="kpi-card">
          <div className="kpi-label">{isEl ? "Αξιολογημένα Ολοκληρωμένα" : "Settled Matches"}</div>
          <div className="kpi-value">{hitRate.totalFinished}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{isEl ? "Επιτυχία Best Pick" : "Best Pick Hit Rate"}</div>
          <div className="kpi-value" style={{ color: "var(--primary-glow)" }}>{hitRate.bestPickPct}%</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{isEl ? "Επιτυχία 1X2 / ML" : "1X2 / ML Hit Rate"}</div>
          <div className="kpi-value">{hitRate.winnerPct}%</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{isEl ? `Μέσο CLV (${hitRate.clvTracked ?? 0} ματς)` : `Avg CLV (${hitRate.clvTracked ?? 0})`}</div>
          <div className="kpi-value" style={{ color: (hitRate.avgClvPct ?? 0) >= 0 ? "var(--primary-glow)" : "#f87171" }}>
            {(hitRate.avgClvPct ?? 0) >= 0 ? "+" : ""}{(hitRate.avgClvPct ?? 0).toFixed(2)}%
          </div>
        </div>
        {hitRate.bySport.map((s) => (
          <div key={s.sport} className="kpi-card">
            <div className="kpi-label" style={{ textTransform: "uppercase" }}>{s.sport} ({s.hits}/{s.total})</div>
            <div className="kpi-value">{s.pct}%</div>
          </div>
        ))}
      </section>
      {hitRate.calibration && hitRate.calibration.length > 0 && (
        <div className="panel">
          <h4 className="panel-title">
            <span>{isEl ? "Calibration (Προβλεπόμενο % vs Πραγματικό %)" : "Calibration (Predicted % vs Actual %)"}</span>
          </h4>
          <table className="data-table">
            <thead>
              <tr>
                <th>{isEl ? "Εύρος Εμπιστοσύνης" : "Confidence Bucket"}</th>
                <th>{isEl ? "Αγώνες" : "Matches"}</th>
                <th>{isEl ? "Προβλεπόμενο" : "Predicted"}</th>
                <th>{isEl ? "Πραγματικό" : "Actual"}</th>
                <th>{isEl ? "Απόκλιση" : "Diff"}</th>
              </tr>
            </thead>
            <tbody>
              {hitRate.calibration.map((b) => (
                <tr key={b.label}>
                  <td><strong>{b.label}</strong></td>
                  <td>{b.hits}/{b.total}</td>
                  <td>{b.predictedPct.toFixed(1)}%</td>
                  <td style={{ color: b.actualPct >= b.predictedPct ? "var(--primary-glow)" : "#fbbf24" }}>
                    <strong>{b.actualPct.toFixed(1)}%</strong>
                  </td>
                  <td style={{ color: b.diffPct >= 0 ? "#34d399" : "#f87171" }}>
                    {b.diffPct >= 0 ? "+" : ""}{b.diffPct.toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="panel-card" style={{ padding: 18, color: "var(--text-secondary)", fontSize: 13 }}>
        {isEl
          ? "Τα παραπάνω ποσοστά υπολογίζονται ζωντανά από τα αποθηκευμένα ολοκληρωμένα ματς στη βάση δεδομένων. Για Προσομοίωση Αγώνα (10.000 σενάρια) άνοιξε οποιονδήποτε αγώνα → Προγνωστικά & Μοντέλο."
          : "All metrics above are calculated live from settled matches stored in the database. For Match Simulator (10,000 runs), open any match → Predictions & Model."}
      </div>
    </div>
  );
}
