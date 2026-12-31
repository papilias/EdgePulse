import { useEffect, useMemo, useState } from "react";
import { fetchHitRate } from "../api";
import type { HitRateDto, Lang } from "../types";

export function ProfitSimulator({ lang }: { lang: Lang }) {
  const isEl = lang === "el";
  const [bankroll, setBankroll] = useState(500);
  const [stakePct, setStakePct] = useState(2);
  const [bets, setBets] = useState(100);
  const [avgOdd, setAvgOdd] = useState(1.95);
  const [winRate, setWinRate] = useState(55);
  const [hitRate, setHitRate] = useState<HitRateDto | null>(null);

  useEffect(() => {
    void fetchHitRate()
      .then((res) => {
        setHitRate(res);
        if (res.totalFinished >= 5 && res.bestPickPct > 0) {
          setWinRate(Math.round(res.bestPickPct));
        }
      })
      .catch(() => setHitRate(null));
  }, []);

  const sim = useMemo(() => {
    const p = winRate / 100;
    const evPerBet = p * avgOdd - 1;
    const points: number[] = [bankroll];
    let cur = bankroll;
    let peak = bankroll;
    let maxDd = 0;

    // Expected trajectory with realistic alternating variance preview
    const winDelta = (avgOdd - 1);
    let acc = 0;
    for (let i = 1; i <= bets; i++) {
      const stake = Math.max(1, cur * (stakePct / 100));
      acc += p;
      const isWin = Math.floor(acc) > Math.floor(acc - p);
      cur = Math.max(0, cur + (isWin ? stake * winDelta : -stake));
      if (cur > peak) peak = cur;
      const dd = peak > 0 ? ((peak - cur) / peak) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
      points.push(cur);
    }

    const profit = cur - bankroll;
    const roi = bankroll > 0 ? (profit / bankroll) * 100 : 0;
    const minY = Math.min(...points) * 0.96;
    const maxY = Math.max(...points, bankroll + 1) * 1.04;
    const spanY = Math.max(1, maxY - minY);
    const w = 680;
    const h = 190;
    const poly = points
      .map((y, idx) => {
        const px = (idx / Math.max(1, points.length - 1)) * w;
        const py = h - ((y - minY) / spanY) * h;
        return `${px.toFixed(1)},${py.toFixed(1)}`;
      })
      .join(" ");
    const baseY = h - ((bankroll - minY) / spanY) * h;

    return {
      finalBankroll: cur,
      profit,
      roi,
      evPct: evPerBet * 100,
      maxDd,
      poly,
      baseY,
      w,
      h
    };
  }, [bankroll, stakePct, bets, avgOdd, winRate]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {hitRate && (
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
      )}

      <div className="panel-card" style={{ padding: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>{isEl ? "Προσομοιωτής Κέρδους & Bankroll (Strategy Simulator)" : "Profit & Bankroll Strategy Simulator"}</h3>
          <span className="ref-alert-tag" style={{ background: sim.evPct >= 0 ? "rgba(16,185,129,0.18)" : "rgba(239,68,68,0.18)", color: sim.evPct >= 0 ? "var(--primary-glow)" : "#f87171" }}>
            EV / Bet: {sim.evPct >= 0 ? "+" : ""}{sim.evPct.toFixed(1)}%
          </span>
        </div>

        <div className="sim-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 14, marginBottom: 18 }}>
          <label className="sim-slider">
            <span>{isEl ? "Αρχικό Κεφάλαιο" : "Starting Bankroll"}: <strong>€{bankroll}</strong></span>
            <input type="range" min={100} max={5000} step={50} value={bankroll} onChange={(e) => setBankroll(Number(e.target.value))} />
          </label>
          <label className="sim-slider">
            <span>{isEl ? "Ποντάρισμα / Στοίχημα" : "Stake Size"}: <strong>{stakePct}%</strong></span>
            <input type="range" min={0.5} max={10} step={0.5} value={stakePct} onChange={(e) => setStakePct(Number(e.target.value))} />
          </label>
          <label className="sim-slider">
            <span>{isEl ? "Πλήθος Στοιχημάτων" : "Number of Bets"}: <strong>{bets}</strong></span>
            <input type="range" min={20} max={500} step={10} value={bets} onChange={(e) => setBets(Number(e.target.value))} />
          </label>
          <label className="sim-slider">
            <span>{isEl ? "Μέση Απόδοση" : "Average Odds"}: <strong>@{avgOdd.toFixed(2)}</strong></span>
            <input type="range" min={1.2} max={3.5} step={0.05} value={avgOdd} onChange={(e) => setAvgOdd(Number(e.target.value))} />
          </label>
          <label className="sim-slider">
            <span>{isEl ? "Ποσοστό Επιτυχίας" : "Win Rate"}: <strong>{winRate}%</strong></span>
            <input type="range" min={25} max={85} step={1} value={winRate} onChange={(e) => setWinRate(Number(e.target.value))} />
          </label>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 16 }}>
          <div className="kpi-card">
            <div className="kpi-label">{isEl ? "Τελικό Κεφάλαιο" : "Final Bankroll"}</div>
            <div className="kpi-value">€{sim.finalBankroll.toFixed(0)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{isEl ? "Καθαρό Κέρδος" : "Net Profit"}</div>
            <div className="kpi-value" style={{ color: sim.profit >= 0 ? "var(--primary-glow)" : "#f87171" }}>
              {sim.profit >= 0 ? "+" : ""}€{sim.profit.toFixed(0)}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">ROI</div>
            <div className="kpi-value" style={{ color: sim.roi >= 0 ? "var(--primary-glow)" : "#f87171" }}>
              {sim.roi >= 0 ? "+" : ""}{sim.roi.toFixed(1)}%
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{isEl ? "Μέγιστη Πτώση" : "Max Drawdown"}</div>
            <div className="kpi-value">{sim.maxDd.toFixed(1)}%</div>
          </div>
        </div>

        <svg viewBox={`0 0 ${sim.w} ${sim.h}`} style={{ width: "100%", height: 210, background: "rgba(7,10,16,0.7)", borderRadius: 12, border: "1px solid var(--border)" }}>
          <line x1={0} y1={sim.baseY} x2={sim.w} y2={sim.baseY} stroke="rgba(148,163,184,0.35)" strokeDasharray="4 4" />
          <polyline
            fill="none"
            stroke={sim.profit >= 0 ? "oklch(0.91 0.16 158)" : "#ef4444"}
            strokeWidth={2.6}
            points={sim.poly}
          />
        </svg>
      </div>
    </div>
  );
}
