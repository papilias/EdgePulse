import { useEffect, useState } from "react";
import { deleteBet, fetchBacktest, fetchBets, fetchEloData, fetchHitRate, fetchPerformanceData } from "../api";
import type { BacktestResultDto, BetsResponseDto, EloDataDto, HitRateDto, Lang, PerformanceDataDto } from "../types";

export function ProfitSimulator({ lang }: { lang: Lang }) {
  const isEl = lang === "el";
  const [hitRate, setHitRate] = useState<HitRateDto | null>(null);
  const [betsData, setBetsData] = useState<BetsResponseDto | null>(null);
  const [eloData, setEloData] = useState<EloDataDto | null>(null);
  const [perfData, setPerfData] = useState<PerformanceDataDto | null>(null);
  const [btEv, setBtEv] = useState(0);
  const [btConf, setBtConf] = useState(55);
  const [btSport, setBtSport] = useState("all");
  const [btDiv1, setBtDiv1] = useState(false);
  const [btResult, setBtResult] = useState<BacktestResultDto | null>(null);
  const [btLoading, setBtLoading] = useState(false);

  useEffect(() => {
    void fetchHitRate().then(setHitRate).catch(() => setHitRate(null));
    void fetchBets().then(setBetsData).catch(() => setBetsData(null));
    void fetchEloData().then(setEloData).catch(() => setEloData(null));
    void fetchPerformanceData().then(setPerfData).catch(() => setPerfData(null));
    void runBt(0, 55, "all", false);
  }, []);

  async function removeBet(id: number) {
    await deleteBet(id);
    const updated = await fetchBets().catch(() => null);
    if (updated) setBetsData(updated);
  }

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
      {betsData && (
        <div className="panel">
          <h4 className="panel-title">
            <span>{isEl ? "Personal Bet Tracker (Αυτόματη εκκαθάριση)" : "Personal Bet Tracker (Auto-settled)"}</span>
            <span style={{ fontSize: 12, color: betsData.summary.netProfit >= 0 ? "#34d399" : "#f87171" }}>
              {betsData.summary.netProfit >= 0 ? "+" : ""}€{betsData.summary.netProfit.toFixed(2)} • ROI {betsData.summary.roiPct >= 0 ? "+" : ""}{betsData.summary.roiPct.toFixed(1)}%
            </span>
          </h4>
          {betsData.bets.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              {isEl ? "Δεν έχεις καταχωρήσει πονταρίσματα ακόμα. Άνοιξε το Δελτίο και πάτα «Καταχώρηση»!" : "No tracked bets yet. Open your Slip and click Track!"}
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr><th>{isEl ? "Αγώνας" : "Match"}</th><th>Pick</th><th>Odd</th><th>Stake</th><th>Status</th><th>P/L</th><th /></tr>
              </thead>
              <tbody>
                {betsData.bets.map((b) => (
                  <tr key={b.id}>
                    <td><strong>{b.matchup}</strong><div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{b.league}</div></td>
                    <td>{b.pick}</td>
                    <td>@{b.odd.toFixed(2)}</td>
                    <td>€{b.stake.toFixed(0)}</td>
                    <td style={{ color: b.status === "won" ? "#34d399" : b.status === "lost" ? "#f87171" : "#fbbf24" }}>{b.status.toUpperCase()}</td>
                    <td style={{ color: (b.profit ?? 0) >= 0 ? "#34d399" : "#f87171" }}>{b.profit === null ? "—" : `${b.profit >= 0 ? "+" : ""}€${b.profit.toFixed(2)}`}</td>
                    <td><button className="icon-btn" style={{ width: 22, height: 22, fontSize: 12 }} onClick={() => void removeBet(b.id)}>×</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {eloData && (eloData.leagueBaselines.length > 0 || eloData.topTeams.length > 0) && (
        <div className="cards-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))" }}>
          {eloData.topTeams.length > 0 && (
            <div className="panel">
              <h4 className="panel-title"><span>{isEl ? "Top Elo Ratings (από ιστορικό βάσης)" : "Top Elo Ratings (DB history)"}</span></h4>
              <table className="data-table">
                <thead><tr><th>{isEl ? "Ομάδα" : "Team"}</th><th>Sport</th><th>Elo</th><th>G</th></tr></thead>
                <tbody>
                  {eloData.topTeams.slice(0, 10).map((t) => (
                    <tr key={`${t.sport}-${t.team}`}><td><strong>{t.team}</strong></td><td>{t.sport}</td><td style={{ color: "var(--primary-glow)" }}>{t.elo.toFixed(1)}</td><td>{t.games}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {eloData.leagueBaselines.length > 0 && (
            <div className="panel">
              <h4 className="panel-title"><span>{isEl ? "Μέσοι Όροι Λίγκας (League Baselines)" : "League Baselines"}</span></h4>
              <table className="data-table">
                <thead><tr><th>{isEl ? "Λίγκα" : "League"}</th><th>Avg</th><th>O2.5</th><th>BTTS</th></tr></thead>
                <tbody>
                  {eloData.leagueBaselines.slice(0, 10).map((l) => (
                    <tr key={`${l.sport}-${l.league}`}><td><strong>{l.league}</strong></td><td>{l.avgTotal.toFixed(2)}</td><td>{l.over25Pct.toFixed(0)}%</td><td>{l.bttsPct.toFixed(0)}%</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {perfData && (perfData.alertsPerf.length > 0 || perfData.modelWeights.length > 0 || perfData.equityCurve.length > 0) && (
        <div className="cards-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))" }}>
          {perfData.alertsPerf.length > 0 && (
            <div className="panel">
              <h4 className="panel-title"><span>{isEl ? "Απόδοση Alerts (ROI ανά σήμα)" : "Alerts Performance (ROI)"}</span></h4>
              <table className="data-table">
                <thead><tr><th>Alert</th><th>Hits</th><th>Hit%</th><th>ROI%</th></tr></thead>
                <tbody>
                  {perfData.alertsPerf.map((a) => (
                    <tr key={a.alertType}>
                      <td><strong>{a.alertType}</strong></td>
                      <td>{a.hits}/{a.total}</td>
                      <td>{a.hitRatePct}%</td>
                      <td style={{ color: a.roiPct >= 0 ? "#34d399" : "#f87171" }}><strong>{a.roiPct >= 0 ? "+" : ""}{a.roiPct}%</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {perfData.modelWeights.length > 0 && (
            <div className="panel">
              <h4 className="panel-title"><span>{isEl ? "Auto-Calibrated Weights" : "Auto-Calibrated Weights"}</span></h4>
              <table className="data-table">
                <thead><tr><th>Sport</th><th>HomeAdv</th><th>O2.5 Bias</th><th>BTTS Bias</th><th>N</th></tr></thead>
                <tbody>
                  {perfData.modelWeights.map((w) => (
                    <tr key={w.sport}>
                      <td><strong>{w.sport}</strong></td>
                      <td>{w.homeAdv.toFixed(3)}</td>
                      <td>{w.o25Bias >= 0 ? "+" : ""}{w.o25Bias.toFixed(3)}</td>
                      <td>{w.bttsBias >= 0 ? "+" : ""}{w.bttsBias.toFixed(3)}</td>
                      <td>{w.sampleSize}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {perfData.equityCurve.length > 1 && (
            <div className="panel">
              <h4 className="panel-title"><span>{isEl ? "Equity / Bankroll Curve" : "Equity / Bankroll Curve"}</span></h4>
              <svg viewBox="0 0 300 90" style={{ width: "100%", height: 90 }}>
                {(() => {
                  const vals = perfData.equityCurve.map((p) => p.betProfit);
                  const min = Math.min(0, ...vals);
                  const max = Math.max(1, ...vals);
                  const span = Math.max(1, max - min);
                  const pts = vals.map((v, i) => {
                    const x = (i / Math.max(1, vals.length - 1)) * 288 + 6;
                    const y = 80 - ((v - min) / span) * 68;
                    return `${x},${y}`;
                  }).join(" ");
                  const zeroY = 80 - ((0 - min) / span) * 68;
                  return (
                    <>
                      <line x1="6" x2="294" y1={zeroY} y2={zeroY} stroke="rgba(148,163,184,0.3)" strokeDasharray="3 3" />
                      <polyline fill="none" stroke="#34d399" strokeWidth="2.5" points={pts} />
                    </>
                  );
                })()}
              </svg>
            </div>
          )}
        </div>
      )}

      {perfData && (
        <div className="cards-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))" }}>
          {(perfData.brierScores?.length ?? 0) > 0 && (
            <div className="panel">
              <h4 className="panel-title"><span>{isEl ? "Brier Score (Ακρίβεια Πιθανοτήτων)" : "Brier Score (Probability Accuracy)"}</span></h4>
              <table className="data-table">
                <thead><tr><th>Model</th><th>N</th><th>Brier ↓</th></tr></thead>
                <tbody>
                  {perfData.brierScores!.map((b) => (
                    <tr key={b.modelName}>
                      <td><strong>{b.modelName}</strong></td>
                      <td>{b.sampleSize}</td>
                      <td style={{ color: b.brierScore <= 0.22 ? "#34d399" : b.brierScore <= 0.25 ? "#fbbf24" : "#f87171" }}>
                        <strong>{b.brierScore.toFixed(4)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {perfData.aliasStats && (
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 8 }}>
                  {isEl
                    ? `Self-Healing Aliases: ${perfData.aliasStats.resolved}/${perfData.aliasStats.total} λυμένα (${perfData.aliasStats.pending} σε αναμονή AI)`
                    : `Self-Healing Aliases: ${perfData.aliasStats.resolved}/${perfData.aliasStats.total} resolved (${perfData.aliasStats.pending} pending)`}
                </div>
              )}
            </div>
          )}

          {(perfData.leagueWeights?.length ?? 0) > 0 && (
            <div className="panel">
              <h4 className="panel-title"><span>{isEl ? "League-Specific Calibration" : "League-Specific Calibration"}</span></h4>
              <table className="data-table">
                <thead><tr><th>League</th><th>HomeAdv</th><th>O2.5</th><th>BTTS</th><th>N</th></tr></thead>
                <tbody>
                  {perfData.leagueWeights!.slice(0, 8).map((l) => (
                    <tr key={`${l.sport}-${l.league}`}>
                      <td><strong>{l.league}</strong></td>
                      <td>{l.homeAdv.toFixed(3)}</td>
                      <td>{l.o25Bias >= 0 ? "+" : ""}{l.o25Bias.toFixed(3)}</td>
                      <td>{l.bttsBias >= 0 ? "+" : ""}{l.bttsBias.toFixed(3)}</td>
                      <td>{l.sampleSize}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {(perfData.aiLearningLog?.length ?? 0) > 0 && (
            <div className="panel">
              <h4 className="panel-title"><span>{isEl ? "AI Learning Log (Τι έμαθε)" : "AI Learning Log"}</span></h4>
              <div style={{ display: "grid", gap: 6, fontSize: 12 }}>
                {perfData.aiLearningLog!.slice(0, 6).map((a, i) => (
                  <div key={i} style={{ background: "var(--bg-input)", border: "1px solid var(--border)", borderRadius: 7, padding: "6px 8px" }}>
                    <div style={{ fontSize: 10.5, color: "var(--primary-glow)", fontWeight: 700, textTransform: "uppercase" }}>
                      {a.category} • {new Date(a.createdAt).toLocaleDateString("el-GR")}
                    </div>
                    <div style={{ color: "var(--text-secondary)", marginTop: 2 }}>{a.summary}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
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
