import { useEffect, useState } from "react";
import { fetchBacktest, fetchHitRate } from "../api";
import type { BacktestResultDto, HitRateDto, Lang } from "../types";

export function ProfitSimulator({ lang }: { lang: Lang }) {
  const isEl = lang === "el";
  const [hitRate, setHitRate] = useState<HitRateDto | null>(null);
  const [btEv, setBtEv] = useState(0);
  const [btConf, setBtConf] = useState(55);
  const [btSport, setBtSport] = useState("all");
  const [btDiv1, setBtDiv1] = useState(false);
  const [btResult, setBtResult] = useState<BacktestResultDto | null>(null);
  const [btLoading, setBtLoading] = useState(false);

  useEffect(() => {
    void fetchHitRate()
      .then((res) => setHitRate(res))
      .catch(() => setHitRate(null));
    void runBt(0, 55, "all", false);
  }, []);

  async function runBt(ev: number, conf: number, sp: string, d1: boolean) {
    setBtLoading(true);
    try {
      const res = await fetchBacktest(ev, conf, sp, d1);
      setBtResult(res);
    } finally {
      setBtLoading(false);
    }
  }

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
      <div className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          <h4 className="panel-title" style={{ margin: 0 }}>
            <span>{isEl ? "Backtesting / Strategy Tester (ιστορικά βάσης)" : "Backtesting / Strategy Tester (DB history)"}</span>
          </h4>
          <button className="primary-btn btn-sm" onClick={() => void runBt(btEv, btConf, btSport, btDiv1)} disabled={btLoading}>
            {btLoading ? "..." : (isEl ? "Δοκιμή Στρατηγικής" : "Run Test")}
          </button>
        </div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
          <label className="filter-group" style={{ minWidth: 110 }}>
            <span>{isEl ? "Ελάχιστο +EV" : "Min +EV"}</span>
            <select value={btEv} onChange={(e) => setBtEv(Number(e.target.value))}>
              <option value={0}>0% ({isEl ? "Όλα" : "All"})</option>
              <option value={3}>≥ +3%</option>
              <option value={5}>≥ +5%</option>
              <option value={8}>≥ +8%</option>
            </select>
          </label>
          <label className="filter-group" style={{ minWidth: 110 }}>
            <span>{isEl ? "Ελάχ. Εμπιστοσύνη" : "Min Conf"}</span>
            <select value={btConf} onChange={(e) => setBtConf(Number(e.target.value))}>
              <option value={0}>0%</option>
              <option value={55}>≥ 55%</option>
              <option value={65}>≥ 65%</option>
              <option value={75}>≥ 75%</option>
            </select>
          </label>
          <label className="filter-group" style={{ minWidth: 120 }}>
            <span>{isEl ? "Άθλημα" : "Sport"}</span>
            <select value={btSport} onChange={(e) => setBtSport(e.target.value)}>
              <option value="all">{isEl ? "Όλα" : "All"}</option>
              <option value="football">{isEl ? "Ποδόσφαιρο" : "Football"}</option>
              <option value="nba">NBA</option>
              <option value="euroleague">EuroLeague</option>
            </select>
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "var(--text-secondary)", alignSelf: "flex-end", paddingBottom: 6 }}>
            <input type="checkbox" checked={btDiv1} onChange={(e) => setBtDiv1(e.target.checked)} />
            {isEl ? "Μόνο Top / Div 1" : "Top / Div 1 only"}
          </label>
        </div>
        {btResult && (
          <div className="mini-stats-grid">
            <div className="mini-stat"><div className="mini-stat-label">{isEl ? "Αγώνες" : "Matches"}</div><div className="mini-stat-val">{btResult.total}</div></div>
            <div className="mini-stat"><div className="mini-stat-label">{isEl ? "Επιτυχίες" : "Hits"}</div><div className="mini-stat-val">{btResult.hits}/{btResult.total}</div></div>
            <div className="mini-stat"><div className="mini-stat-label">Hit-Rate</div><div className="mini-stat-val" style={{ color: "var(--primary-glow)" }}>{btResult.hitRatePct}%</div></div>
            <div className="mini-stat"><div className="mini-stat-label">{isEl ? "Μ.Ο. Απόδοση" : "Avg Odd"}</div><div className="mini-stat-val">@{btResult.avgOdd.toFixed(2)}</div></div>
            <div className="mini-stat">
              <div className="mini-stat-label">{isEl ? "Κέρδος (1u flat)" : "Profit (1u flat)"}</div>
              <div className="mini-stat-val" style={{ color: btResult.flatProfitUnits >= 0 ? "#34d399" : "#f87171" }}>
                {btResult.flatProfitUnits >= 0 ? "+" : ""}{btResult.flatProfitUnits.toFixed(2)}u
              </div>
            </div>
            <div className="mini-stat">
              <div className="mini-stat-label">ROI%</div>
              <div className="mini-stat-val" style={{ color: btResult.roiPct >= 0 ? "#34d399" : "#f87171" }}>
                {btResult.roiPct >= 0 ? "+" : ""}{btResult.roiPct.toFixed(1)}%
              </div>
            </div>
          </div>
        )}
      </div>
      <div className="panel-card" style={{ padding: 18, color: "var(--text-secondary)", fontSize: 13 }}>
        {isEl
          ? "Τα παραπάνω ποσοστά υπολογίζονται ζωντανά από τα αποθηκευμένα ολοκληρωμένα ματς στη βάση δεδομένων. Για Προσομοίωση Αγώνα (10.000 σενάρια) άνοιξε οποιονδήποτε αγώνα → Προγνωστικά & Μοντέλο."
          : "All metrics above are calculated live from settled matches stored in the database. For Match Simulator (10,000 runs), open any match → Predictions & Model."}
      </div>
    </div>
  );
}
