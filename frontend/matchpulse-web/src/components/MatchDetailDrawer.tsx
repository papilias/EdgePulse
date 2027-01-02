import { useEffect, useState } from "react";
import { fetchAiAnalysis, fetchMatchCenter, simulateMatch } from "../api";
import { localizeCountry, t } from "../i18n";
import type { AiAnalysisDto, Lang, MatchCenterDto, MatchWithPredictionDto, PredictionDto } from "../types";
import { CompBar, RadarChart, ScoreHeatmap, StrictnessGauge } from "./Charts";
import { PitchLineups } from "./PitchLineups";

type DrawerTab = "predictions" | "live" | "lineups" | "stats" | "referee" | "h2h";

function fmtDate(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function computePressure(stats: { label: string; home: string; away: string }[]) {
  const num = (v: string) => parseFloat(v.replace("%", "")) || 0;
  const find = (re: RegExp) => stats.find((s) => re.test(s.label));
  const shots = find(/total shots/i);
  const sot = find(/shots on goal/i);
  const corners = find(/corner/i);
  const poss = find(/possession/i);
  const dangerous = find(/dangerous/i);
  if (!shots && !sot && !corners && !poss) return null;

  const hRaw =
    (sot ? num(sot.home) * 14 : 0) +
    (shots ? num(shots.home) * 4 : 0) +
    (corners ? num(corners.home) * 6 : 0) +
    (dangerous ? num(dangerous.home) * 0.8 : 0) +
    (poss ? num(poss.home) * 0.3 : 0);
  const aRaw =
    (sot ? num(sot.away) * 14 : 0) +
    (shots ? num(shots.away) * 4 : 0) +
    (corners ? num(corners.away) * 6 : 0) +
    (dangerous ? num(dangerous.away) * 0.8 : 0) +
    (poss ? num(poss.away) * 0.3 : 0);

  const tot = Math.max(1, hRaw + aRaw);
  const home = Math.max(0, Math.min(100, Math.round((hRaw / tot) * 100)));
  const away = 100 - home;
  return { home, away };
}

function buildInPlayTip(stats: { label: string; home: string; away: string }[], homeName: string, awayName: string, isEl: boolean): string | null {
  if (stats.length === 0) return null;
  const num = (v: string) => parseFloat(v.replace("%", "")) || 0;
  const find = (re: RegExp) => stats.find((s) => re.test(s.label));
  const shots = find(/total shots/i);
  const sot = find(/shots on goal/i);
  const corners = find(/corner/i);
  const cards = find(/yellow/i);

  const tips: string[] = [];
  if (sot) {
    const h = num(sot.home), a = num(sot.away);
    if (h >= a + 2) tips.push(isEl ? `Πίεση ${homeName} (${h}-${a} τελικές στην εστία) → κοίτα Επόμενο Γκολ / Over 0.5 ${homeName}` : `${homeName} pressure (${h}-${a} SoT) → consider Next Goal ${homeName}`);
    else if (a >= h + 2) tips.push(isEl ? `Πίεση ${awayName} (${a}-${h} τελικές στην εστία) → κοίτα Επόμενο Γκολ / Over 0.5 ${awayName}` : `${awayName} pressure (${a}-${h} SoT) → consider Next Goal ${awayName}`);
  } else if (shots) {
    const h = num(shots.home), a = num(shots.away);
    if (h + a >= 10) tips.push(isEl ? `Ανοιχτός ρυθμός (${h + a} σουτ) → Over Γκολ / BTTS` : `Open tempo (${h + a} shots) → Over Goals / BTTS`);
  }
  if (corners) {
    const tot = num(corners.home) + num(corners.away);
    if (tot >= 6) tips.push(isEl ? `Πολλά κόρνερ ήδη (${tot}) → Over ${Math.floor(tot) + 2.5} Κόρνερ` : `High corner pace (${tot}) → Over ${Math.floor(tot) + 2.5} Corners`);
  }
  if (cards) {
    const tot = num(cards.home) + num(cards.away);
    if (tot >= 3) tips.push(isEl ? `Σκληρό ματς (${tot} κίτρινες) → Over ${Math.floor(tot) + 1.5} Κάρτες` : `Physical match (${tot} yellows) → Over ${Math.floor(tot) + 1.5} Cards`);
  }
  return tips.length > 0 ? tips.join(" • ") : null;
}

interface Props {
  item: MatchWithPredictionDto;
  initialTab: DrawerTab;
  lang: Lang;
  starred: boolean;
  onClose: () => void;
  onToggleSlip: (item: MatchWithPredictionDto) => void;
}

export function MatchDetailDrawer({ item, initialTab, lang, starred, onClose, onToggleSlip }: Props) {
  const { match: m } = item;
  const isFb = m.sport === "football";
  const [tab, setTab] = useState<DrawerTab>(initialTab);
  const [pred, setPred] = useState<PredictionDto>(item.prediction);
  const [formW, setFormW] = useState(65);
  const [homeAdv, setHomeAdv] = useState(112);
  const [refW, setRefW] = useState(100);
  const [simLoading, setSimLoading] = useState(false);
  const [center, setCenter] = useState<MatchCenterDto | null>(null);
  const [centerLoading, setCenterLoading] = useState(false);
  const [ai, setAi] = useState<AiAnalysisDto | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiQuestion, setAiQuestion] = useState("");
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [aiAsking, setAiAsking] = useState(false);

  async function askAiQuestion() {
    const q = aiQuestion.trim();
    if (!q || aiAsking) return;
    setAiAsking(true);
    try {
      const res = await fetchAiAnalysis(m.id, m.date, lang, true, q);
      setAiAnswer(res.summary);
    } finally {
      setAiAsking(false);
    }
  }
  const [mcResult, setMcResult] = useState<{
    runs: number;
    homePct: number;
    drawPct: number;
    awayPct: number;
    over25Pct: number;
    bttsPct: number;
    avgScore: string;
    topScores: { score: string; pct: number }[];
  } | null>(null);

  function makeSeededRng(seedStr: string): () => number {
    let h = 2166136261;
    for (let i = 0; i < seedStr.length; i++) {
      h ^= seedStr.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    let a = h >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function samplePoisson(lambda: number, rand: () => number): number {
    const L = Math.exp(-Math.max(0.05, lambda));
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rand();
    } while (p > L && k < 15);
    return k - 1;
  }

  function sampleNormal(mean: number, std: number, rand: () => number): number {
    const u1 = Math.max(1e-7, rand());
    const u2 = rand();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + z * std;
  }

  function runMonteCarlo() {
    const runs = 10000;
    // Deterministic seeded PRNG (zero Math.random) — reproducible for the exact match & slider settings
    const rand = makeSeededRng(`${m.id}|${pred.expectedHome}|${pred.expectedAway}`);
    let hw = 0, dr = 0, aw = 0, o25 = 0, btts = 0, hSum = 0, aSum = 0;
    const scoreMap = new Map<string, number>();

    for (let i = 0; i < runs; i++) {
      const hs = isFb
        ? samplePoisson(pred.expectedHome, rand)
        : Math.max(40, Math.round(sampleNormal(pred.expectedHome, m.sport === "nba" ? 11 : 8.5, rand)));
      const as = isFb
        ? samplePoisson(pred.expectedAway, rand)
        : Math.max(40, Math.round(sampleNormal(pred.expectedAway, m.sport === "nba" ? 11 : 8.5, rand)));
      hSum += hs;
      aSum += as;
      if (hs > as) hw++;
      else if (hs === as) dr++;
      else aw++;
      if (isFb) {
        if (hs + as >= 3) o25++;
        if (hs > 0 && as > 0) btts++;
        const key = `${hs}-${as}`;
        scoreMap.set(key, (scoreMap.get(key) ?? 0) + 1);
      }
    }

    const topScores = [...scoreMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([score, cnt]) => ({ score, pct: Math.round((cnt / runs) * 1000) / 10 }));

    setMcResult({
      runs,
      homePct: Math.round((hw / runs) * 1000) / 10,
      drawPct: Math.round((dr / runs) * 1000) / 10,
      awayPct: Math.round((aw / runs) * 1000) / 10,
      over25Pct: Math.round((o25 / runs) * 1000) / 10,
      bttsPct: Math.round((btts / runs) * 1000) / 10,
      avgScore: `${(hSum / runs).toFixed(isFb ? 2 : 1)} - ${(aSum / runs).toFixed(isFb ? 2 : 1)}`,
      topScores
    });
  }

  useEffect(() => {
    setTab(initialTab);
    setPred(item.prediction);
    setFormW(65);
    setHomeAdv(112);
    setRefW(100);
    setCenter(null);
    setMcResult(null);
    setAi(null);
  }, [item, initialTab]);

  async function runAiAnalysis(refresh = false) {
    setAiLoading(true);
    try {
      const res = await fetchAiAnalysis(m.id, m.date, lang, refresh);
      setAi(res);
    } finally {
      setAiLoading(false);
    }
  }

  useEffect(() => {
    if ((tab !== "live" && tab !== "lineups") || center || centerLoading) return;
    setCenterLoading(true);
    void fetchMatchCenter(m.id, m.sport)
      .then((res) => setCenter(res))
      .catch(() => setCenter({ matchId: m.id, sport: m.sport, source: "Unavailable", teamStats: [], players: [], injuries: [] }))
      .finally(() => setCenterLoading(false));
  }, [tab, center, centerLoading, m.id, m.sport]);

  async function runSimulate(fw: number, ha: number, rw: number) {
    setSimLoading(true);
    try {
      const next = await simulateMatch(m.id, m.date, fw, ha / 100, rw, lang);
      setPred(next);
    } finally {
      setSimLoading(false);
    }
  }

  function downloadMatchJson() {
    const blob = new Blob([JSON.stringify({ match: m, prediction: pred }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${m.home.shortName}_vs_${m.away.shortName}_${m.date}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const hPct = Math.round(pred.homeProb * 100);
  const dPct = isFb ? Math.round(pred.drawProb * 100) : 0;
  const aPct = Math.max(0, 100 - hPct - dPct);
  const r = m.referee;
  const sLabel = r.strictness >= 72 ? t(lang, "strictHigh") : r.strictness >= 52 ? t(lang, "strictMid") : t(lang, "strictLow");

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside className="detail-drawer" role="dialog" aria-modal="true">
        <div className="drawer-header">
          <div className="drawer-header-top">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className={`sport-chip chip-${m.sport}`}>{m.flag} {m.league}</span>
              <span className={`source-tag ${m.origin.mode === "LIVE" ? "live" : ""}`}>{m.origin.mode}</span>
              <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{localizeCountry(m.country, lang)} • {m.tier}</span>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="ghost-btn btn-sm" onClick={() => onToggleSlip({ match: m, prediction: pred })}>
                {starred ? "★" : "☆"} {t(lang, "slip")}
              </button>
              <button className="icon-btn" onClick={onClose} aria-label="Close">×</button>
            </div>
          </div>

          <div className="drawer-matchup">
            <div className="drawer-team">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {m.home.logoUrl ? (
                  <img src={m.home.logoUrl} alt={m.home.name} style={{ width: 32, height: 32, objectFit: "contain" }} />
                ) : (
                  <span className="team-badge" style={{ background: m.home.color, width: 30, height: 30 }}>{m.home.shortName}</span>
                )}
                <span className="drawer-team-name">{m.home.name}</span>
              </div>
              <span className="form-dots" title="Παλαιότερο → Νεότερο">
                {[...m.home.form].slice(0, 5).reverse().map((f, i) => <span key={i} className={`form-dot f-${f.toLowerCase()}`}>{f}</span>)}
              </span>
            </div>
            <div className="drawer-score-box">
              <div className="drawer-score">{m.score ? `${m.score.home} - ${m.score.away}` : m.time}</div>
              {m.status === "live" && (
                <div style={{ fontSize: 11, fontWeight: 700, color: "#f87171", marginTop: 2 }}>
                  ● LIVE{m.minute && m.minute !== "LIVE" ? ` ${m.minute}` : ""}
                </div>
              )}
              <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontFamily: "var(--mono)" }}>{fmtDate(m.date)}</div>
            </div>
            <div className="drawer-team away">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="drawer-team-name">{m.away.name}</span>
                {m.away.logoUrl ? (
                  <img src={m.away.logoUrl} alt={m.away.name} style={{ width: 32, height: 32, objectFit: "contain" }} />
                ) : (
                  <span className="team-badge" style={{ background: m.away.color, width: 30, height: 30 }}>{m.away.shortName}</span>
                )}
              </div>
              <span className="form-dots" title="Παλαιότερο → Νεότερο">
                {[...m.away.form].slice(0, 5).reverse().map((f, i) => <span key={i} className={`form-dot f-${f.toLowerCase()}`}>{f}</span>)}
              </span>
            </div>
          </div>
        </div>

        <div className="drawer-tabs">
          {(["predictions", "live", "lineups", "stats", "referee", "h2h"] as DrawerTab[]).map((id) => (
            <button key={id} className={`drawer-tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>
              {id === "predictions"
                ? t(lang, "dtabPred")
                : id === "live"
                  ? (lang === "el" ? "Live Stats & Παίκτες" : "Live Stats & Players")
                  : id === "lineups"
                    ? (lang === "el" ? "Ενδεκάδες & Γήπεδο" : "Lineups & Pitch")
                    : id === "stats"
                      ? t(lang, "dtabStats")
                      : id === "referee"
                        ? t(lang, "dtabRef")
                        : t(lang, "dtabH2h")}
            </button>
          ))}
        </div>

        <div className="drawer-body">
          {tab === "lineups" && (
            centerLoading ? (
              <div className="panel" style={{ textAlign: "center", color: "var(--text-secondary)" }}>
                {lang === "el" ? "Φόρτωση ενδεκάδων & αλλαγών..." : "Loading lineups & substitutions..."}
              </div>
            ) : center && center.lineups && center.lineups.length > 0 ? (
              <PitchLineups
                lineups={center.lineups}
                substitutions={center.substitutions ?? []}
                homeColor={m.home.color}
                awayColor={m.away.color}
              />
            ) : (
              <div className="panel" style={{ textAlign: "center", color: "var(--text-secondary)" }}>
                {lang === "el" ? "Οι ενδεκάδες δεν έχουν ανακοινωθεί ακόμα." : "Lineups have not been announced yet."}
              </div>
            )
          )}
          {tab === "live" && (
            <>
              {centerLoading ? (
                <div className="panel" style={{ textAlign: "center", color: "var(--text-secondary)" }}>
                  {lang === "el" ? "Φόρτωση live boxscore, κόρνερ, καρτών & παικτών..." : "Loading live boxscore, corners, cards & players..."}
                </div>
              ) : (
                <>
                  <div className="panel">
                    <h4 className="panel-title">
                      <span>{lang === "el" ? "Στατιστικά Αγώνα (Κόρνερ, Οφσάιντ, Κάρτες, Σουτ)" : "Match Statistics (Corners, Offsides, Cards, Shots)"}</span>
                      <span style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 400 }}>{center?.source}</span>
                    </h4>
                    {center && center.teamStats.length > 0 ? (
                      <>
                        {(() => {
                          const pr = computePressure(center.teamStats);
                          if (!pr) return null;
                          const label =
                            pr.home >= 60
                              ? (lang === "el" ? `Έντονη πίεση ${m.home.shortName}` : `Heavy ${m.home.shortName} pressure`)
                              : pr.away >= 60
                                ? (lang === "el" ? `Έντονη πίεση ${m.away.shortName}` : `Heavy ${m.away.shortName} pressure`)
                                : (lang === "el" ? "Ισορροπημένος ρυθμός" : "Balanced momentum");
                          return (
                            <div style={{ marginBottom: 12, padding: "10px 12px", borderRadius: 10, background: "rgba(15,23,42,0.7)", border: "1px solid rgba(16,185,129,0.22)" }}>
                              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 6 }}>
                                <strong>{m.home.shortName} {pr.home}</strong>
                                <span style={{ color: "var(--primary-glow)", fontWeight: 600 }}>⚡ {label}</span>
                                <strong>{pr.away} {m.away.shortName}</strong>
                              </div>
                              <div className="prob-bar" style={{ height: 8 }}>
                                <div className="pb-home" style={{ width: `${pr.home}%` }} />
                                <div className="pb-away" style={{ width: `${pr.away}%` }} />
                              </div>
                            </div>
                          );
                        })()}
                        {(() => {
                          const tip = buildInPlayTip(center.teamStats, m.home.shortName, m.away.shortName, lang === "el");
                          return tip ? (
                            <div className="callout callout-info" style={{ marginBottom: 12 }}>
                              <strong>{lang === "el" ? "Live Σύσταση (βάσει εξέλιξης):" : "In-Play Signal:"}</strong> {tip}
                            </div>
                          ) : null;
                        })()}
                        <table className="data-table">
                        <thead><tr><th>{m.home.shortName}</th><th>Stat</th><th>{m.away.shortName}</th></tr></thead>
                        <tbody>
                          {center.teamStats.map((s) => (
                            <tr key={s.label}>
                              <td><strong>{s.home}</strong></td>
                              <td style={{ color: "var(--text-secondary)" }}>{s.label}</td>
                              <td><strong>{s.away}</strong></td>
                            </tr>
                          ))}
                        </tbody>
                        </table>
                      </>
                    ) : (
                      <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                        {m.status === "live"
                          ? (lang === "el"
                            ? "Δεν υπάρχουν διαθέσιμα live στατιστικά για αυτή τη διοργάνωση."
                            : "No live statistics feed is available for this competition.")
                          : m.status === "finished"
                            ? (lang === "el"
                              ? "Δεν καταγράφηκαν live στατιστικά για αυτόν τον αγώνα."
                              : "No live statistics were recorded for this match.")
                            : (lang === "el"
                              ? "Δεν υπάρχουν ακόμα διαθέσιμα live στατιστικά (θα εμφανιστούν μόλις ξεκινήσει ο αγώνας)."
                              : "Live stats will appear once the match begins.")}
                      </div>
                    )}
                  </div>

                  {center && center.injuries.length > 0 && (
                    <div className="panel">
                      <h4 className="panel-title">{lang === "el" ? "Απουσίες / Τραυματισμοί" : "Injuries & Absences"}</h4>
                      <table className="data-table">
                        <thead><tr><th>Player</th><th>Team</th><th>Reason</th></tr></thead>
                        <tbody>
                          {center.injuries.map((inj, i) => (
                            <tr key={i}>
                              <td><strong>{inj.player}</strong></td>
                              <td style={{ color: "var(--text-secondary)" }}>{inj.team}</td>
                              <td style={{ color: "#fbbf24" }}>{inj.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {center && center.players.length > 0 && (
                    <div className="panel">
                      <h4 className="panel-title">{lang === "el" ? "Κορυφαίοι Παίκτες" : "Top Players"}</h4>
                      <table className="data-table">
                        <thead><tr><th>Player</th><th>Team</th><th>Stats</th><th>Detail</th><th>Rating</th></tr></thead>
                        <tbody>
                          {center.players.map((pl, i) => (
                            <tr key={i}>
                              <td><strong>{pl.name}</strong></td>
                              <td style={{ color: "var(--text-secondary)" }}>{pl.team}</td>
                              <td>{pl.primary}</td>
                              <td style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>{pl.secondary}</td>
                              <td><strong style={{ color: "var(--primary-glow)" }}>{pl.rating}</strong></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          {tab === "predictions" && (
            <>
              {(() => {
                const hasReal = !isFb || (m.home.last5?.length ?? 0) > 0 || (m.away.last5?.length ?? 0) > 0 || Boolean(item.marketOdds);
                if (!hasReal) {
                  return (
                    <div className="callout callout-info" style={{ borderColor: "rgba(148,163,184,0.35)", background: "rgba(148,163,184,0.08)" }}>
                      <strong>{lang === "el" ? "Αναμονή στατιστικών:" : "Awaiting real stats:"}</strong>{" "}
                      {lang === "el"
                        ? "Δεν υπάρχουν ακόμα πραγματικά Last-5 ή αποδόσεις αγοράς για αυτόν τον αγώνα, οπότε δεν εμφανίζεται τεχνητή πρόταση."
                        : "Real Last-5 or market odds are not yet available for this fixture, so no placeholder pick is shown."}
                    </div>
                  );
                }
                return (
                  <div className="callout callout-info">
                    <div><strong>1. {t(lang, "bestPick")}:</strong> {pred.bestPick.label} ({pred.bestPick.confidence}%, @{pred.bestPick.fairOdd.toFixed(2)}) — {pred.bestPick.reason}</div>
                    {(() => {
                      let comboLabel = "";
                      let comboProb = 0;
                      if (isFb) {
                        const leg1 = pred.homeProb >= 0.50 ? { label: `1 (${m.home.shortName})`, p: pred.homeProb }
                          : pred.awayProb >= 0.50 ? { label: `2 (${m.away.shortName})`, p: pred.awayProb }
                          : { label: "1X", p: pred.homeProb + pred.drawProb };
                        const refReal = !m.referee.isEstimated && !m.referee.statsEstimated;
                        const leg2 = pred.over15 >= 0.70 ? { label: "Over 1.5", p: pred.over15 }
                          : pred.bttsYes >= 0.56 ? { label: "GG", p: pred.bttsYes }
                          : (refReal && pred.over45CardsProb >= 0.56) ? { label: lang === "el" ? "Over 4.5 Κάρτες" : "Over 4.5 Cards", p: pred.over45CardsProb }
                          : { label: lang === "el" ? "Over 9.5 Κόρνερ" : "Over 9.5 Corners", p: pred.over95CornersProb };
                        comboLabel = `${leg1.label} & ${leg2.label}`;
                        comboProb = Math.min(0.85, leg1.p * leg2.p * 1.06);
                      } else {
                        const leg1 = pred.homeProb >= pred.awayProb
                          ? { label: `ML ${m.home.shortName}`, p: pred.homeProb }
                          : { label: `ML ${m.away.shortName}`, p: pred.awayProb };
                        const leg2 = pred.overTotalProb >= pred.underTotalProb
                          ? { label: `Over ${pred.marketLine}`, p: pred.overTotalProb }
                          : { label: `Under ${pred.marketLine}`, p: pred.underTotalProb };
                        comboLabel = `${leg1.label} & ${leg2.label}`;
                        comboProb = leg1.p * leg2.p;
                      }
                      const comboOdd = Math.round((1 / Math.max(0.12, comboProb)) * 100) / 100;
                      return (
                        <div style={{ marginTop: 6, color: "var(--text-secondary)" }}>
                          <strong style={{ color: "var(--primary-glow)" }}>2. {lang === "el" ? "Δεύτερη Πρόταση (Combo)" : "2nd Pick (Combo)"}:</strong>{" "}
                          {comboLabel} ({Math.round(comboProb * 100)}%, @{comboOdd.toFixed(2)})
                        </div>
                      );
                    })()}
                  </div>
                );
              })()}

              {(() => {
                let funPick: { label: string; odd: number; prob: number } | null = null;
                if (isFb) {
                  const hasReal = (m.home.last5?.length ?? 0) > 0 || (m.away.last5?.length ?? 0) > 0 || Boolean(item.marketOdds);
                  if (hasReal) {
                    if (pred.over35 >= 0.3 && pred.over35 <= 0.48) funPick = { label: "Over 3.5 Goals", odd: Math.round((1 / pred.over35) * 100) / 100, prob: Math.round(pred.over35 * 100) };
                    else {
                      const ts = pred.topScores?.find((s) => s.score !== "1-1") ?? pred.topScores?.[0];
                      if (ts && ts.p >= 0.08 && ts.p <= 0.22) funPick = { label: lang === "el" ? `Ακριβές Σκορ ${ts.score}` : `Exact Score ${ts.score}`, odd: Math.round((1 / ts.p) * 100) / 100, prob: Math.round(ts.p * 100) };
                    }
                  }
                } else {
                  const dogHome = pred.homeProb < pred.awayProb;
                  const dp = dogHome ? pred.homeProb : pred.awayProb;
                  if (dp >= 0.20 && dp <= 0.49) {
                    funPick = { label: lang === "el" ? `Έκπληξη: ${dogHome ? m.home.name : m.away.name}` : `Upset: ${dogHome ? m.home.name : m.away.name}`, odd: Math.round((1 / dp) * 100) / 100, prob: Math.round(dp * 100) };
                  }
                }
                return funPick ? (
                  <div className="callout" style={{ borderColor: "rgba(251,191,36,0.4)", background: "rgba(251,191,36,0.08)" }}>
                    <strong style={{ color: "#fbbf24" }}>🎲 Fun Bet ({lang === "el" ? "Ρίσκο — εκτός Hit-Rate" : "Risk — excluded from Hit-Rate"}):</strong>{" "}
                    {funPick.label} ({funPick.prob}%, @{funPick.odd.toFixed(2)})
                  </div>
                ) : null;
              })()}

              <div className="panel" style={{ borderColor: "rgba(16,185,129,0.28)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h4 className="panel-title" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
                    <span>{lang === "el" ? "AI Analyst (Σκεπτικό & Απουσίες)" : "AI Analyst (Reasoning & Absences)"}</span>
                    {ai && (
                      <span
                        className="source-tag live"
                        style={
                          ai.tag === "High Value"
                            ? { background: "rgba(16,185,129,0.2)", color: "#34d399" }
                            : ai.tag === "Trap Game"
                              ? { background: "rgba(251,191,36,0.2)", color: "#fbbf24" }
                              : ai.tag === "Skip"
                                ? { background: "rgba(248,113,113,0.2)", color: "#f87171" }
                                : undefined
                        }
                      >
                        {ai.tag} • {ai.verdict}{ai.stakeMultiplier && ai.stakeMultiplier !== 1 ? ` • Stake ${ai.stakeMultiplier}x` : ""}
                      </span>
                    )}
                  </h4>
                  <button className="ghost-btn btn-sm" onClick={() => void runAiAnalysis(Boolean(ai))} disabled={aiLoading}>
                    {aiLoading
                      ? (lang === "el" ? "Ανάλυση..." : "Analyzing...")
                      : ai
                        ? (lang === "el" ? "Ανανέωση" : "Refresh")
                        : (lang === "el" ? "Τρέξε Ανάλυση" : "Run Analysis")}
                  </button>
                </div>
                {ai && (
                  <div style={{ marginTop: 10, fontSize: 12.5 }}>
                    <div style={{ color: "var(--text-primary)", marginBottom: 8 }}>{ai.summary}</div>
                    {ai.bullets.length > 0 && (
                      <ul style={{ margin: "0 0 8px 18px", padding: 0, display: "grid", gap: 4, color: "var(--text-secondary)" }}>
                        {ai.bullets.map((b, i) => <li key={i}>{b}</li>)}
                      </ul>
                    )}
                    {ai.risks.length > 0 && (
                      <div style={{ marginTop: 6, padding: "6px 10px", borderRadius: 8, background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.25)", color: "#fcd34d", fontSize: 12 }}>
                        <strong>{lang === "el" ? "Κίνδυνοι:" : "Risks:"}</strong> {ai.risks.join(" • ")}
                      </div>
                    )}
                    <div style={{ marginTop: 6, fontSize: 11, color: "var(--text-muted)" }}>
                      {ai.mode === "gemini" ? "Gemini Flash" : (lang === "el" ? "Ανάλυση κανόνων & δεδομένων" : "Data & rules analyst")}
                      {ai.confidenceAdjust !== 0 ? ` • Adj: ${ai.confidenceAdjust > 0 ? "+" : ""}${ai.confidenceAdjust}%` : ""}
                      {ai.cached ? (lang === "el" ? " • από cache" : " • cached") : ""}
                    </div>
                  </div>
                )}
              </div>

              <div className="panel">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h4 className="panel-title" style={{ margin: 0 }}>
                    <span>{lang === "el" ? "Προσομοίωση Αγώνα (10.000 σενάρια)" : "Match Simulator (10,000 runs)"}</span>
                  </h4>
                  <button className="primary-btn btn-sm" onClick={runMonteCarlo}>
                    {lang === "el" ? "Τρέξε Προσομοίωση" : "Run Simulation"}
                  </button>
                </div>
                {mcResult && (
                  <div style={{ marginTop: 12 }}>
                    <div className="mini-stats-grid">
                      <div className="mini-stat"><div className="mini-stat-label">{m.home.shortName} Win</div><div className="mini-stat-val" style={{ color: "var(--primary-glow)" }}>{mcResult.homePct}%</div></div>
                      {isFb && <div className="mini-stat"><div className="mini-stat-label">Draw</div><div className="mini-stat-val">{mcResult.drawPct}%</div></div>}
                      <div className="mini-stat"><div className="mini-stat-label">{m.away.shortName} Win</div><div className="mini-stat-val">{mcResult.awayPct}%</div></div>
                      <div className="mini-stat"><div className="mini-stat-label">Avg Score</div><div className="mini-stat-val">{mcResult.avgScore}</div></div>
                      {isFb && <div className="mini-stat"><div className="mini-stat-label">Over 2.5</div><div className="mini-stat-val">{mcResult.over25Pct}%</div></div>}
                      {isFb && <div className="mini-stat"><div className="mini-stat-label">BTTS</div><div className="mini-stat-val">{mcResult.bttsPct}%</div></div>}
                    </div>
                    {isFb && mcResult.topScores.length > 0 && (
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                        {mcResult.topScores.map((s) => (
                          <span key={s.score} className="card-chip" style={{ padding: "4px 8px" }}>
                            <strong>{s.score}</strong> ({s.pct}%)
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                  <input
                    type="text"
                    value={aiQuestion}
                    onChange={(e) => setAiQuestion(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") void askAiQuestion(); }}
                    placeholder={lang === "el" ? "Ρώτησε το AI για αυτό το ματς (π.χ. Αξίζει το GG;)" : "Ask AI about this match (e.g. Is BTTS worth it?)"}
                    style={{ flex: 1, background: "var(--bg-input)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 8, padding: "6px 10px", fontSize: 12 }}
                  />
                  <button className="ghost-btn btn-sm" onClick={() => void askAiQuestion()} disabled={aiAsking || !aiQuestion.trim()}>
                    {aiAsking ? "..." : (lang === "el" ? "Ερώτηση" : "Ask")}
                  </button>
                </div>
                {aiAnswer && (
                  <div style={{ marginTop: 8, fontSize: 12, color: "var(--text-secondary)", background: "rgba(16,185,129,0.06)", border: "1px solid rgba(16,185,129,0.22)", borderRadius: 8, padding: "8px 10px", lineHeight: 1.55 }}>
                    <strong style={{ color: "var(--primary-glow)" }}>AI Q&A:</strong> {aiAnswer}
                  </div>
                )}
              </div>

              {item.marketOdds?.books && item.marketOdds.books.length > 0 && (
                <div className="panel">
                  <h4 className="panel-title">
                    <span>{lang === "el" ? "Αποδόσεις ανά Bookmaker" : "Bookmaker Odds Matrix"}</span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{item.marketOdds.bookmakerCount} books</span>
                  </h4>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Bookmaker</th>
                        <th>1</th>
                        {isFb && <th>X</th>}
                        <th>2</th>
                        <th>O/U {item.marketOdds.totalLine ?? ""}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {item.marketOdds.sharpBook && (
                        <tr style={{ background: "rgba(167,139,250,0.08)" }}>
                          <td><strong style={{ color: "#c4b5fd" }}>No-Vig Fair ({item.marketOdds.sharpBook})</strong></td>
                          <td style={{ fontFamily: "var(--mono)", color: "#c4b5fd" }}>{item.marketOdds.sharpFairHome?.toFixed(2) ?? "—"}</td>
                          {isFb && <td style={{ fontFamily: "var(--mono)", color: "#c4b5fd" }}>{item.marketOdds.sharpFairDraw?.toFixed(2) ?? "—"}</td>}
                          <td style={{ fontFamily: "var(--mono)", color: "#c4b5fd" }}>{item.marketOdds.sharpFairAway?.toFixed(2) ?? "—"}</td>
                          <td style={{ fontSize: 11, color: "#c4b5fd" }}>
                            {item.marketOdds.sharpEdgePct !== undefined ? `Edge ${item.marketOdds.sharpEdgePct >= 0 ? "+" : ""}${item.marketOdds.sharpEdgePct}% (${item.marketOdds.sharpEdgeSide})` : "—"}
                          </td>
                        </tr>
                      )}
                      {item.marketOdds.books.map((b) => (
                        <tr key={b.bookmaker}>
                          <td><strong>{b.bookmaker}</strong></td>
                          <td style={{ fontFamily: "var(--mono)" }}>{b.home?.toFixed(2) ?? "—"}</td>
                          {isFb && <td style={{ fontFamily: "var(--mono)" }}>{b.draw?.toFixed(2) ?? "—"}</td>}
                          <td style={{ fontFamily: "var(--mono)" }}>{b.away?.toFixed(2) ?? "—"}</td>
                          <td style={{ fontFamily: "var(--mono)", fontSize: 11.5 }}>
                            {b.over ? `${b.over.toFixed(2)}` : "—"} / {b.under ? `${b.under.toFixed(2)}` : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="panel">
                <h4 className="panel-title"><span>{isFb ? "1X2 Fair Probabilities" : "Moneyline Fair Probabilities"}</span></h4>
                <div className="prob-labels" style={{ marginBottom: 6, fontSize: 12.5 }}>
                  <span>1 • <strong>{hPct}%</strong> (@{pred.fairOdds.home.toFixed(2)})</span>
                  {isFb && pred.fairOdds.draw && <span>X • <strong>{dPct}%</strong> (@{pred.fairOdds.draw.toFixed(2)})</span>}
                  <span>2 • <strong>{aPct}%</strong> (@{pred.fairOdds.away.toFixed(2)})</span>
                </div>
                <div className="prob-bar" style={{ height: 12 }}>
                  <div className="pb-home" style={{ width: `${hPct}%` }} />
                  {isFb && <div className="pb-draw" style={{ width: `${dPct}%` }} />}
                  <div className="pb-away" style={{ width: `${aPct}%` }} />
                </div>
              </div>

              <div className="panel">
                <h4 className="panel-title">
                  <span>{t(lang, "simulatorTitle")} {simLoading ? "…" : ""}</span>
                  <button
                    className="ghost-btn btn-sm"
                    onClick={() => {
                      setFormW(65); setHomeAdv(112); setRefW(100);
                      void runSimulate(65, 112, 100);
                    }}
                  >
                    {t(lang, "resetSim")}
                  </button>
                </h4>
                <div className="sim-grid">
                  <div className="sim-control">
                    <label><span>{t(lang, "simForm")}</span><strong>{formW}%</strong></label>
                    <input type="range" min={0} max={100} value={formW} onChange={(e) => setFormW(Number(e.target.value))} onMouseUp={() => void runSimulate(formW, homeAdv, refW)} onTouchEnd={() => void runSimulate(formW, homeAdv, refW)} onKeyUp={() => void runSimulate(formW, homeAdv, refW)} />
                  </div>
                  <div className="sim-control">
                    <label><span>{t(lang, "simHome")}</span><strong>{(homeAdv / 100).toFixed(2)}×</strong></label>
                    <input type="range" min={100} max={125} value={homeAdv} onChange={(e) => setHomeAdv(Number(e.target.value))} onMouseUp={() => void runSimulate(formW, homeAdv, refW)} onTouchEnd={() => void runSimulate(formW, homeAdv, refW)} onKeyUp={() => void runSimulate(formW, homeAdv, refW)} />
                  </div>
                  <div className="sim-control">
                    <label><span>{t(lang, "simRef")}</span><strong>{refW}%</strong></label>
                    <input type="range" min={0} max={150} value={refW} onChange={(e) => setRefW(Number(e.target.value))} onMouseUp={() => void runSimulate(formW, homeAdv, refW)} onTouchEnd={() => void runSimulate(formW, homeAdv, refW)} onKeyUp={() => void runSimulate(formW, homeAdv, refW)} />
                  </div>
                </div>
              </div>

              <div className="panel">
                <div className="markets-grid">
                  {isFb ? (
                    <>
                      <div className="market-box highlight"><div className="market-name">Best Pick</div><div className="market-pick">{pred.bestPick.label}</div><div className="market-odds">{pred.bestPick.confidence}% • @{pred.bestPick.fairOdd.toFixed(2)}</div></div>
                      <div className="market-box"><div className="market-name">O1.5 / O2.5 / O3.5</div><div className="market-pick">{Math.round(pred.over15 * 100)}% / {Math.round(pred.over25 * 100)}% / {Math.round(pred.over35 * 100)}%</div><div className="market-odds">xG: {pred.expectedTotal}</div></div>
                      <div className="market-box"><div className="market-name">BTTS</div><div className="market-pick">{Math.round(pred.bttsYes * 100)}% / {Math.round(pred.bttsNo * 100)}%</div></div>
                      <div className="market-box"><div className="market-name">Handicap</div><div className="market-pick">{pred.ahLine}</div></div>
                      <div className="market-box"><div className="market-name">Corners</div><div className="market-pick">{pred.expCorners}</div><div className="market-odds">O9.5: {Math.round(pred.over95CornersProb * 100)}%</div></div>
                      <div className="market-box"><div className="market-name">Cards / Pen</div><div className="market-pick">{pred.expYellows} YC • {pred.expFouls} F</div><div className="market-odds">Pen: {pred.penProb}%</div></div>
                    </>
                  ) : (
                    <>
                      <div className="market-box highlight"><div className="market-name">Best Pick</div><div className="market-pick">{pred.bestPick.label}</div><div className="market-odds">{pred.bestPick.confidence}% • @{pred.bestPick.fairOdd.toFixed(2)}</div></div>
                      <div className="market-box"><div className="market-name">Projected Score</div><div className="market-pick">{pred.expectedHome} - {pred.expectedAway}</div><div className="market-odds">Total: {pred.expectedTotal}</div></div>
                      <div className="market-box"><div className="market-name">Spread</div><div className="market-pick">{pred.spreadLine}</div></div>
                      <div className="market-box"><div className="market-name">Total ({pred.marketLine})</div><div className="market-pick">O {Math.round(pred.overTotalProb * 100)}% / U {Math.round(pred.underTotalProb * 100)}%</div></div>
                      <div className="market-box"><div className="market-name">Fouls / FTs</div><div className="market-pick">{pred.expFouls} F • {pred.expFts} FT</div></div>
                    </>
                  )}
                </div>
              </div>

              {isFb && pred.matrix && (
                <div className="panel">
                  <h4 className="panel-title"><span>Poisson Exact Score Matrix</span></h4>
                  <ScoreHeatmap matrix={pred.matrix} homeShort={m.home.shortName} awayShort={m.away.shortName} />
                </div>
              )}

              {!isFb && pred.quarters && (
                <div className="panel">
                  <h4 className="panel-title"><span>Quarter Projections</span></h4>
                  <div className="mini-stats-grid" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
                    {pred.quarters.map((q) => (
                      <div key={q.q} className="mini-stat">
                        <div className="mini-stat-label">{q.q}</div>
                        <div className="mini-stat-val">{q.home} - {q.away}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === "stats" && (
            <>
              <div className="two-col">
                <div className="panel">
                  <h4 className="panel-title">Stat Comparison</h4>
                  {isFb ? (
                    <>
                      <CompBar label="Goals For" homeVal={m.home.goalsForAvg} awayVal={m.away.goalsForAvg} />
                      <CompBar label="xG For" homeVal={m.home.xgForAvg} awayVal={m.away.xgForAvg} />
                      <CompBar label="Shots" homeVal={m.home.shotsAvg} awayVal={m.away.shotsAvg} />
                      <CompBar label="Corners" homeVal={m.home.cornersForAvg} awayVal={m.away.cornersForAvg} />
                      <CompBar label="Possession" homeVal={m.home.possessionAvg} awayVal={m.away.possessionAvg} suffix="%" />
                      <CompBar label="Yellows" homeVal={m.home.yellowAvg} awayVal={m.away.yellowAvg} />
                    </>
                  ) : (
                    <>
                      <CompBar label="PPG" homeVal={m.home.ppg} awayVal={m.away.ppg} />
                      <CompBar label="ORtg" homeVal={m.home.ortg} awayVal={m.away.ortg} />
                      <CompBar label="DRtg" homeVal={m.home.drtg} awayVal={m.away.drtg} />
                      <CompBar label="Pace" homeVal={m.home.pace} awayVal={m.away.pace} />
                      <CompBar label="Rebounds" homeVal={m.home.rebAvg} awayVal={m.away.rebAvg} />
                      <CompBar label="3P%" homeVal={m.home.threePctAvg} awayVal={m.away.threePctAvg} suffix="%" />
                    </>
                  )}
                </div>
                <div className="panel">
                  <h4 className="panel-title">Radar Profile</h4>
                  <RadarChart
                    homeName={m.home.shortName}
                    awayName={m.away.shortName}
                    axes={
                      isFb
                        ? [
                            { label: "ATT", home: m.home.goalsForAvg, away: m.away.goalsForAvg, max: 3.2 },
                            { label: "xG", home: m.home.xgForAvg, away: m.away.xgForAvg, max: 3.2 },
                            { label: "SHOTS", home: m.home.shotsAvg, away: m.away.shotsAvg, max: 20 },
                            { label: "CORN", home: m.home.cornersForAvg, away: m.away.cornersForAvg, max: 9 },
                            { label: "POSS", home: m.home.possessionAvg, away: m.away.possessionAvg, max: 75 },
                            { label: "DISC", home: Math.max(0.5, 4.5 - m.home.yellowAvg), away: Math.max(0.5, 4.5 - m.away.yellowAvg), max: 4.5 }
                          ]
                        : [
                            { label: "ORtg", home: m.home.ortg, away: m.away.ortg, max: 128 },
                            { label: "PPG", home: m.home.ppg, away: m.away.ppg, max: m.sport === "nba" ? 132 : 98 },
                            { label: "PACE", home: m.home.pace, away: m.away.pace, max: m.sport === "nba" ? 108 : 80 },
                            { label: "REB", home: m.home.rebAvg, away: m.away.rebAvg, max: m.sport === "nba" ? 54 : 44 },
                            { label: "AST", home: m.home.astAvg, away: m.away.astAvg, max: m.sport === "nba" ? 34 : 26 },
                            { label: "3P%", home: m.home.threePctAvg, away: m.away.threePctAvg, max: 46 }
                          ]
                    }
                  />
                </div>
              </div>
              <div className="two-col">
                {[m.home, m.away].map((team) => {
                  const l5 = team.last5 ?? [];
                  const hasAdv = isFb ? l5.some((g) => g.xg !== undefined || g.shots !== undefined) : l5.some((g) => g.reb !== undefined || g.fgPct !== undefined);
                  return (
                    <div key={team.name} className="panel" style={{ padding: 12 }}>
                      <h4 className="panel-title">{team.name} — Last 5</h4>
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Opp</th>
                            <th>Res</th>
                            <th>Score</th>
                            {hasAdv && (isFb ? <><th>xG</th><th>Sh</th><th>Cor</th></> : <><th>REB</th><th>AST</th><th>FG%</th></>)}
                          </tr>
                        </thead>
                        <tbody>
                          {l5.map((g, i) => (
                            <tr key={i}>
                              <td style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>{fmtDate(g.date)}</td>
                              <td><span style={{ opacity: 0.65 }}>{g.venue}</span> {g.opponent}</td>
                              <td><span className={`form-dot f-${g.result.toLowerCase()}`}>{g.result}</span></td>
                              <td style={{ whiteSpace: "nowrap", fontFamily: "var(--mono)" }}><strong>{g.score}</strong></td>
                              {hasAdv && (isFb
                                ? <><td>{g.xg ?? "—"}</td><td>{g.shots ?? "—"}</td><td>{g.corners ?? "—"}</td></>
                                : <><td>{g.reb ?? "—"}</td><td>{g.ast ?? "—"}</td><td>{g.fgPct !== undefined ? `${g.fgPct}%` : "—"}</td></>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {tab === "referee" && (
            <>
              {r.isEstimated || r.statsEstimated || r.gamesOfficiated === 0 || /\btba\b/i.test(r.name) ? (
                <>
                  <div className="callout callout-info">
                    <strong>
                      {r.isEstimated || /\btba\b/i.test(r.name)
                        ? (lang === "el" ? "Δεν έχει ανακοινωθεί διαιτητής" : "Referee not announced")
                        : r.name}
                      :
                    </strong>{" "}
                    {lang === "el"
                      ? `Δεν υπάρχουν ακόμα πραγματικά καταγεγραμμένα στατιστικά διαιτητή (θα αποθηκευτούν αυτόματα μόλις ολοκληρωθούν αγώνες του).`
                      : `No verified individual referee statistics recorded yet (auto-collected as matches finish).`}
                  </div>
                  <div className="panel">
                    <h4 className="panel-title">{lang === "el" ? `Μέσοι Όροι Πρωταθλήματος (${m.league})` : `League Averages (${m.league})`}</h4>
                    <div className="mini-stats-grid">
                      {isFb ? (
                        <>
                          <div className="mini-stat"><div className="mini-stat-label">Μ.Ο. Κίτρινες</div><div className="mini-stat-val" style={{ color: "#facc15" }}>{r.leagueAvgYellow}</div></div>
                          <div className="mini-stat"><div className="mini-stat-label">Ομάδα ({m.home.shortName})</div><div className="mini-stat-val">{m.home.yellowAvg > 0 ? `${m.home.yellowAvg} YC` : "—"}</div></div>
                          <div className="mini-stat"><div className="mini-stat-label">Ομάδα ({m.away.shortName})</div><div className="mini-stat-val">{m.away.yellowAvg > 0 ? `${m.away.yellowAvg} YC` : "—"}</div></div>
                        </>
                      ) : (
                        <>
                          <div className="mini-stat"><div className="mini-stat-label">Μ.Ο. Φάουλ</div><div className="mini-stat-val">{r.leagueAvgFouls}</div></div>
                          <div className="mini-stat"><div className="mini-stat-label">Ομάδα ({m.home.shortName})</div><div className="mini-stat-val">{m.home.foulsAvg} F</div></div>
                          <div className="mini-stat"><div className="mini-stat-label">Ομάδα ({m.away.shortName})</div><div className="mini-stat-val">{m.away.foulsAvg} F</div></div>
                        </>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="two-col">
                    <div className="panel" style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                      <h4 className="panel-title" style={{ width: "100%" }}><span>{r.name}</span><span className="panel-sub">{r.gamesOfficiated} games</span></h4>
                      <StrictnessGauge score={r.strictness} label={sLabel} />
                      <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 6 }}>{localizeCountry(r.country, lang)}</div>
                    </div>
                    <div className="panel">
                      <h4 className="panel-title">Referee Averages</h4>
                      <div className="mini-stats-grid">
                        {isFb ? (
                          <>
                            <div className="mini-stat"><div className="mini-stat-label">YC/G</div><div className="mini-stat-val" style={{ color: "#facc15" }}>{r.yellowPerGame}</div></div>
                            <div className="mini-stat"><div className="mini-stat-label">RC/G</div><div className="mini-stat-val" style={{ color: "#ef4444" }}>{r.redPerGame}</div></div>
                            <div className="mini-stat"><div className="mini-stat-label">Fouls/G</div><div className="mini-stat-val">{r.foulsPerGame}</div></div>
                            <div className="mini-stat"><div className="mini-stat-label">Pen/G</div><div className="mini-stat-val">{r.penaltiesPerGame}</div></div>
                            <div className="mini-stat"><div className="mini-stat-label">O2.5%</div><div className="mini-stat-val">{r.over25Pct}%</div></div>
                            <div className="mini-stat"><div className="mini-stat-label">BTTS%</div><div className="mini-stat-val">{r.bttsPct}%</div></div>
                          </>
                        ) : (
                          <>
                            <div className="mini-stat"><div className="mini-stat-label">Fouls/G</div><div className="mini-stat-val">{r.foulsPerGame}</div></div>
                            <div className="mini-stat"><div className="mini-stat-label">FTs/G</div><div className="mini-stat-val">{r.ftPerGame}</div></div>
                            <div className="mini-stat"><div className="mini-stat-label">Tech/G</div><div className="mini-stat-val">{r.techPerGame}</div></div>
                            <div className="mini-stat"><div className="mini-stat-label">Pts Impact</div><div className="mini-stat-val">{r.totalPointsImpact >= 0 ? "+" : ""}{r.totalPointsImpact}</div></div>
                            <div className="mini-stat"><div className="mini-stat-label">Home Win%</div><div className="mini-stat-val">{r.homeWinPct}%</div></div>
                            <div className="mini-stat"><div className="mini-stat-label">Over%</div><div className="mini-stat-val">{r.overPct}%</div></div>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  {r.recentGames.length > 0 && (
                    <div className="panel">
                      <h4 className="panel-title">Recent Officiated Matches</h4>
                      <table className="data-table">
                        <thead>
                          <tr><th>Date</th><th>Fixture</th><th>Score</th>{isFb ? <><th>YC</th><th>RC</th><th>Fouls</th></> : <><th>Fouls</th><th>FTs</th><th>Total</th></>}</tr>
                        </thead>
                        <tbody>
                          {r.recentGames.map((g, i) => (
                            <tr key={i}>
                              <td style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--text-muted)" }}>{fmtDate(g.date)}</td>
                              <td>{g.fixture}</td>
                              <td><strong>{g.score}</strong></td>
                              {isFb ? <><td>{g.yellows}</td><td>{g.reds}</td><td>{g.fouls}</td></> : <><td>{g.fouls}</td><td>{g.fts}</td><td>{g.totalPts}</td></>}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {tab === "h2h" && (
            <>
              <div className="panel">
                <h4 className="panel-title">Head-to-Head</h4>
                <table className="data-table">
                  <thead><tr><th>Date</th><th>Venue</th><th>Score</th><th>{isFb ? "Cards" : "Fouls"}</th></tr></thead>
                  <tbody>
                    {m.h2h.map((h, i) => (
                      <tr key={i}>
                        <td style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--text-muted)" }}>{fmtDate(h.date)}</td>
                        <td>{h.venue}</td>
                        <td><strong>{h.homeScore} - {h.awayScore}</strong></td>
                        <td>{h.cardsOrFouls}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="panel">
                <h4 className="panel-title">Data Provenance</h4>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5, color: "var(--text-secondary)" }}>
                  <div><strong style={{ color: "var(--text)" }}>Mode:</strong> <span className="code-inline">{m.origin.mode}</span></div>
                  <div><strong style={{ color: "var(--text)" }}>Fixture:</strong> {m.origin.fixtureSource}</div>
                  <div><strong style={{ color: "var(--text)" }}>Stats:</strong> {m.origin.statsSource}</div>
                  <div><strong style={{ color: "var(--text)" }}>Referee:</strong> {m.origin.refereeSource}</div>
                </div>
                <button className="primary-btn" style={{ marginTop: 12 }} onClick={downloadMatchJson}>Download JSON</button>
              </div>
            </>
          )}
        </div>
      </aside>
    </>
  );
}
