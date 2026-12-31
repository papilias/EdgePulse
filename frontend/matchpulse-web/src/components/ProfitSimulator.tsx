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
        {hitRate.bySport.map((s) => (
          <div key={s.sport} className="kpi-card">
            <div className="kpi-label" style={{ textTransform: "uppercase" }}>{s.sport} ({s.hits}/{s.total})</div>
            <div className="kpi-value">{s.pct}%</div>
          </div>
        ))}
      </section>
      <div className="panel-card" style={{ padding: 18, color: "var(--text-secondary)", fontSize: 13 }}>
        {isEl
          ? "Τα παραπάνω ποσοστά υπολογίζονται ζωντανά από τα αποθηκευμένα ολοκληρωμένα ματς στη βάση δεδομένων. Για Monte Carlo προσομοίωση (10.000 runs) άνοιξε οποιονδήποτε αγώνα → Προγνωστικά & Μοντέλο."
          : "All metrics above are calculated live from settled matches stored in the database. For Monte Carlo match simulation (10,000 runs), open any match → Predictions & Model."}
      </div>
    </div>
  );
}
