import { useState } from "react";
import type { Lang, MatchWithPredictionDto } from "../types";

function TeamCrest({ logoUrl, shortName, color, name }: { logoUrl?: string; shortName: string; color: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (logoUrl && !failed) {
    return (
      <img
        src={logoUrl}
        alt={name}
        width={24}
        height={24}
        loading="lazy"
        onError={() => setFailed(true)}
        style={{ width: 24, height: 24, objectFit: "contain", borderRadius: 4, flexShrink: 0 }}
      />
    );
  }
  return <span className="team-badge" style={{ background: color }}>{shortName}</span>;
}

interface Props {
  item: MatchWithPredictionDto;
  lang: Lang;
  starred: boolean;
  onOpen: (matchId: string, tab?: "predictions" | "referee") => void;
  onToggleSlip: (item: MatchWithPredictionDto) => void;
}

function FormDots({ form }: { form: string[] }) {
  // Display oldest on the left -> newest on the right
  return (
    <span className="form-dots" title="Παλαιότερο → Νεότερο">
      {[...form].slice(0, 5).reverse().map((r, i) => (
        <span key={i} className={`form-dot f-${r.toLowerCase()}`}>
          {r}
        </span>
      ))}
    </span>
  );
}

function gradePick(item: MatchWithPredictionDto): boolean | null {
  const { match: m, prediction: p } = item;
  if (m.status !== "finished" || !m.score) return null;
  const hg = m.score.home;
  const ag = m.score.away;
  const lbl = p.bestPick.shortLabel.toUpperCase();
  if (lbl.startsWith("1X")) return hg >= ag;
  if (lbl.startsWith("X2")) return ag >= hg;
  if (lbl.startsWith("1") || lbl.startsWith(`ML ${m.home.shortName.toUpperCase()}`)) return hg > ag;
  if (lbl.startsWith("2") || lbl.startsWith(`ML ${m.away.shortName.toUpperCase()}`)) return ag > hg;
  if (lbl.includes("OVER 1.5")) return hg + ag >= 2;
  if (lbl.includes("OVER 2.5")) return hg + ag >= 3;
  if (lbl.includes("UNDER 2.5")) return hg + ag <= 2;
  if (lbl.includes("U 3.5") || lbl.includes("UNDER 3.5")) return hg + ag <= 3;
  if (lbl.includes("2-3")) return hg + ag >= 2 && hg + ag <= 3;
  if (lbl.includes("GG")) return hg > 0 && ag > 0;
  return null;
}

export function MatchRow({ item, lang, starred, onOpen, onToggleSlip }: Props) {
  const { match: m, prediction: p } = item;
  const isFb = m.sport === "football";
  const pickWon = gradePick(item);
  const hPct = Math.round(p.homeProb * 100);
  const dPct = isFb ? Math.round(p.drawProb * 100) : 0;
  const aPct = Math.max(0, 100 - hPct - dPct);

  const alertLabel: Record<string, string> = {
    cards: "ALERT ΚΑΡΤΕΣ",
    fouls: "ALERT ΦΑΟΥΛ",
    pen: "ALERT ΠΕΝΑΛΤΙ",
    totals: "ALERT OVER"
  };

  // Detect upcoming fixtures whose kickoff time on today's date has already passed (delayed feed/postponed)
  const isPastKickoff = (() => {
    if (m.status !== "upcoming" || !/^\d{2}:\d{2}$/.test(m.time)) return false;
    const now = new Date();
    const todayAthens = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Athens", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    if (m.date !== todayAthens) return false;
    const [hh, mm] = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Athens", hour: "2-digit", minute: "2-digit", hour12: false }).format(now).split(":").map(Number);
    const [kh, km] = m.time.split(":").map(Number);
    return (hh * 60 + mm) - (kh * 60 + km) >= 15;
  })();

  return (
    <div className="match-row" onClick={() => onOpen(m.id, "predictions")}>
      <div className="match-time-col">
        <span className="match-clock">{m.time}</span>
        <span className={`match-status-pill st-${isPastKickoff ? "upcoming" : m.status}`} style={isPastKickoff ? { color: "#fbbf24", borderColor: "rgba(251,191,36,0.4)" } : undefined}>
          {m.status === "live"
            ? (m.minute && m.minute !== "LIVE" ? `● LIVE ${m.minute}` : "● LIVE")
            : m.status === "finished"
              ? "FT"
              : isPastKickoff
                ? (lang === "el" ? "ΑΝΑΜΟΝΗ FEED" : "AWAITING")
                : (lang === "el" ? "ΠΡΟΣΕΧΩΣ" : "PRE")}
        </span>
      </div>

      <div className="match-teams-col">
        <div className="team-line">
          <div className="team-name-wrap">
            <TeamCrest logoUrl={m.home.logoUrl} shortName={m.home.shortName} color={m.home.color} name={m.home.name} />
            <span className="team-name">{m.home.name}</span>
          </div>
          <div className="team-right">
            <FormDots form={m.home.form} />
            <span className="team-score">{m.score ? m.score.home : "—"}</span>
          </div>
        </div>
        <div className="team-line">
          <div className="team-name-wrap">
            <TeamCrest logoUrl={m.away.logoUrl} shortName={m.away.shortName} color={m.away.color} name={m.away.name} />
            <span className="team-name">{m.away.name}</span>
          </div>
          <div className="team-right">
            <FormDots form={m.away.form} />
            <span className="team-score">{m.score ? m.score.away : "—"}</span>
          </div>
        </div>
      </div>

      <div className="match-prob-col">
        {isFb && (m.home.last5?.length ?? 0) === 0 && (m.away.last5?.length ?? 0) === 0 && !item.marketOdds ? (
          <div style={{ fontSize: 11.5, color: "var(--text-muted)", fontStyle: "italic", padding: "6px 0" }}>
            {lang === "el" ? "Χωρίς πραγματικά δεδομένα ακόμα" : "No real data yet"}
          </div>
        ) : (
          <>
            <div className="prob-labels">
              <span>1 <strong>{hPct}%</strong></span>
              {isFb ? <span>X <strong>{dPct}%</strong></span> : <span style={{ color: "var(--text-muted)" }}>ML</span>}
              <span>2 <strong>{aPct}%</strong></span>
            </div>
            <div className="prob-bar">
              <div className="pb-home" style={{ width: `${hPct}%` }} />
              {isFb && <div className="pb-draw" style={{ width: `${dPct}%` }} />}
              <div className="pb-away" style={{ width: `${aPct}%` }} />
            </div>
            <div className="proj-score-line">
              <span>{isFb ? "xG" : "Proj"}: {p.expectedHome} - {p.expectedAway}</span>
              <span>{isFb ? `O2.5 ${Math.round(p.over25 * 100)}%` : `Tot ${p.expectedTotal}`}</span>
            </div>
          </>
        )}
      </div>

      <div className="match-pred-col">
        {isFb && (m.home.last5?.length ?? 0) === 0 && (m.away.last5?.length ?? 0) === 0 && !item.marketOdds ? (
          <div
            className="pick-badge"
            style={{ background: "rgba(30,42,63,0.45)", borderColor: "rgba(148,163,184,0.28)", color: "var(--text-secondary)", borderStyle: "dashed" }}
          >
            <span>{lang === "el" ? "Αναμονή στατιστικών" : "Awaiting stats"}</span>
          </div>
        ) : (
          <>
            <div
              className={`pick-badge ${p.bestPick.confidence >= 70 ? "high" : ""}`}
              style={
                pickWon === true
                  ? { background: "rgba(16,185,129,0.22)", borderColor: "#34d399", color: "#6ee7b7" }
                  : pickWon === false
                    ? { background: "rgba(239,68,68,0.18)", borderColor: "#f87171", color: "#fca5a5" }
                    : undefined
              }
            >
              <span>{pickWon === true ? "✓ " : pickWon === false ? "✗ " : ""}{p.bestPick.shortLabel}</span>
              <span className="pick-conf">{p.bestPick.confidence}%</span>
            </div>
            {(() => {
              const alerts: { label: string; style: React.CSSProperties }[] = [];
              const hasReal = !isFb || (m.home.last5?.length ?? 0) > 0 || (m.away.last5?.length ?? 0) > 0 || Boolean(item.marketOdds);
              if (item.marketOdds && (item.marketOdds.sharpEdgePct ?? 0) >= 1.5 && (item.marketOdds.bestValuePct ?? 0) > 0 && p.bestPick.confidence >= 60) {
                alerts.unshift({ label: "🏆 GOLD PICK", style: { background: "rgba(250,204,21,0.22)", color: "#fde047", borderColor: "rgba(250,204,21,0.55)" } });
              }
              if (p.refAlert && !m.referee.statsEstimated) {
                alerts.push({ label: alertLabel[p.refAlert] ?? "ALERT", style: { background: "rgba(245,158,11,0.18)", color: "#fbbf24", borderColor: "rgba(245,158,11,0.45)" } });
              }
              if (isFb && !m.referee.statsEstimated && m.referee.redPerGame >= 0.28) {
                alerts.push({ label: lang === "el" ? "🟥 ALERT ΚΟΚΚΙΝΗ" : "🟥 RED ALERT", style: { background: "rgba(239,68,68,0.2)", color: "#fca5a5", borderColor: "rgba(239,68,68,0.5)" } });
              }
              if (item.marketOdds && ((item.marketOdds.homeDropPct ?? 0) >= 7 || (item.marketOdds.awayDropPct ?? 0) >= 7)) {
                alerts.push({ label: "🔥 STEAM MOVE", style: { background: "rgba(249,115,22,0.2)", color: "#fdba74", borderColor: "rgba(249,115,22,0.5)" } });
              }
              if (isFb && hasReal && p.over25 >= 0.65 && p.bttsYes >= 0.62) {
                alerts.push({ label: "⚽ GOAL FEST", style: { background: "rgba(34,211,238,0.18)", color: "#67e8f9", borderColor: "rgba(34,211,238,0.45)" } });
              }
              if (hasReal && p.bestPick.confidence >= 72) {
                alerts.push({ label: lang === "el" ? "⚡ ΥΨΗΛΗ ΕΜΠΙΣΤΟΣΥΝΗ" : "⚡ HIGH CONF", style: { background: "rgba(16,185,129,0.18)", color: "#34d399", borderColor: "rgba(16,185,129,0.4)" } });
              }
              if (alerts.length === 0) return null;
              return (
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 3 }}>
                  {alerts.map((a) => (
                    <span key={a.label} className="ref-alert-tag" style={a.style}>{a.label}</span>
                  ))}
                </div>
              );
            })()}
            <div className="pick-meta">
              <span>@{p.bestPick.fairOdd.toFixed(2)}</span>
              {(() => {
                const mo = item.marketOdds;
                if (!mo) return <span>{isFb ? `GG ${Math.round(p.bttsYes * 100)}%` : p.spreadLine}</span>;
                const lbl = p.bestPick.shortLabel.toUpperCase();
                const bookieOdd = lbl.startsWith("1") || lbl.startsWith(`ML ${m.home.shortName.toUpperCase()}`) ? mo.homeOdd
                  : lbl.startsWith("2") || lbl.startsWith(`ML ${m.away.shortName.toUpperCase()}`) ? mo.awayOdd
                  : lbl.includes("OVER 2.5") && mo.totalLine === 2.5 ? mo.overOdd
                  : lbl.includes("UNDER 2.5") && mo.totalLine === 2.5 ? mo.underOdd
                  : undefined;
                return bookieOdd
                  ? <span style={{ color: "var(--primary-glow)" }}>{lang === "el" ? "Book" : "Book"}: @{bookieOdd.toFixed(2)}</span>
                  : <span>{isFb ? `GG ${Math.round(p.bttsYes * 100)}%` : p.spreadLine}</span>;
              })()}
            </div>
          </>
        )}
        {item.marketOdds && (item.marketOdds.homeOdd || item.marketOdds.awayOdd) && (
          <div className="pick-meta" style={{ marginTop: 3, gap: 6, flexWrap: "wrap" }}>
            <span
              title={`${lang === "el" ? "Καλύτερες αποδόσεις αγοράς" : "Best market odds"} (${item.marketOdds.bookmakerCount} bookmakers)${item.marketOdds.bestHomeBook ? ` • 1: ${item.marketOdds.bestHomeBook}` : ""}${item.marketOdds.bestAwayBook ? ` • 2: ${item.marketOdds.bestAwayBook}` : ""}`}
              style={{ color: "var(--text-secondary)" }}
            >
              {lang === "el" ? "Αγορά" : "Market"}: {item.marketOdds.homeOdd?.toFixed(2) ?? "—"}
              {item.marketOdds.bestHomeBook ? <small style={{ opacity: 0.72 }}> ({item.marketOdds.bestHomeBook})</small> : null}
              {isFb && item.marketOdds.drawOdd ? ` / ${item.marketOdds.drawOdd.toFixed(2)}` : ""}
              {` / ${item.marketOdds.awayOdd?.toFixed(2) ?? "—"}`}
              {item.marketOdds.bestAwayBook ? <small style={{ opacity: 0.72 }}> ({item.marketOdds.bestAwayBook})</small> : null}
            </span>
            {item.marketOdds.sharpEdgePct !== undefined && item.marketOdds.sharpEdgePct >= 1.5 && (
              <span
                className="ref-alert-tag"
                style={{ background: "rgba(167,139,250,0.2)", color: "#c4b5fd", borderColor: "rgba(167,139,250,0.45)" }}
                title={`No-Vig Fair (${item.marketOdds.sharpBook}) vs best soft book`}
              >
                SHARP +{item.marketOdds.sharpEdgePct.toFixed(1)}% ({item.marketOdds.sharpEdgeSide})
              </span>
            )}
            {item.marketOdds.bestValuePct !== undefined && item.marketOdds.bestValuePct >= 5 && (
              <span
                className="ref-alert-tag"
                style={{ background: "rgba(16,185,129,0.18)", color: "#34d399", borderColor: "rgba(16,185,129,0.4)" }}
                title="Model fair odd vs best market odd (+EV)"
              >
                +{item.marketOdds.bestValuePct.toFixed(1)}% EV ({item.marketOdds.bestValueSide})
              </span>
            )}
            {item.marketOdds.homeDropPct !== undefined && item.marketOdds.homeDropPct >= 5 && item.marketOdds.openingHomeOdd && item.marketOdds.homeOdd && (
              <span
                className="ref-alert-tag"
                style={{ background: "rgba(245,158,11,0.18)", color: "#fbbf24", borderColor: "rgba(245,158,11,0.4)" }}
                title={`Opening vs current Home odd`}
              >
                ↓1: {item.marketOdds.openingHomeOdd.toFixed(2)}→{item.marketOdds.homeOdd.toFixed(2)}
              </span>
            )}
            {item.marketOdds.awayDropPct !== undefined && item.marketOdds.awayDropPct >= 5 && item.marketOdds.openingAwayOdd && item.marketOdds.awayOdd && (
              <span
                className="ref-alert-tag"
                style={{ background: "rgba(245,158,11,0.18)", color: "#fbbf24", borderColor: "rgba(245,158,11,0.4)" }}
                title={`Opening vs current Away odd`}
              >
                ↓2: {item.marketOdds.openingAwayOdd.toFixed(2)}→{item.marketOdds.awayOdd.toFixed(2)}
              </span>
            )}
            {(() => {
              const h = item.marketOdds.homeOdd;
              const d = isFb ? item.marketOdds.drawOdd : undefined;
              const a = item.marketOdds.awayOdd;
              if (!h || !a || (isFb && !d)) return null;
              const inv = 1 / h + (isFb && d ? 1 / d : 0) + 1 / a;
              if (inv >= 1) return null;
              const arbPct = ((1 / inv) - 1) * 100;
              return (
                <span
                  className="ref-alert-tag"
                  style={{ background: "rgba(34,211,238,0.18)", color: "#22d3ee", borderColor: "rgba(34,211,238,0.5)" }}
                  title="Arbitrage / Surebet detected across bookmakers"
                >
                  SUREBET +{arbPct.toFixed(1)}%
                </span>
              );
            })()}
          </div>
        )}
      </div>

      <div className="match-ref-col">
        {m.referee.isEstimated || /\btba\b/i.test(m.referee.name) ? (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "4px 10px",
                borderRadius: 999,
                fontSize: 11.5,
                fontWeight: 500,
                color: "var(--text-secondary)",
                background: "rgba(30, 42, 63, 0.45)",
                border: "1px dashed rgba(148, 163, 184, 0.28)"
              }}
            >
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--text-muted)", opacity: 0.7 }} />
              {lang === "el" ? "Χωρίς ορισμό διαιτητή" : "Referee pending"}
            </span>
          </div>
        ) : (
          <>
            <div className="ref-name-line" title={m.referee.name}>
              <span style={{ color: "var(--amber)" }}>●</span>
              <span>{m.referee.name}</span>
            </div>
            <div className="ref-stats-line">
              {m.referee.statsEstimated ? (
                <span style={{ fontSize: 11, color: "var(--text-muted)", fontStyle: "italic" }}>
                  {lang === "el" ? "Στατιστικά διαιτητή σε αναμονή" : "Referee stats pending"}
                </span>
              ) : isFb ? (
                <>
                  <span className="card-chip"><span className="yc-icon" />{m.referee.yellowPerGame}</span>
                  <span className="card-chip"><span className="rc-icon" />{m.referee.redPerGame}</span>
                  <span className="card-chip">F:{m.referee.foulsPerGame}</span>
                </>
              ) : (
                <>
                  <span className="card-chip">F:{m.referee.foulsPerGame}</span>
                  <span className="card-chip">FT:{m.referee.ftPerGame}</span>
                  <span className="card-chip">{m.referee.totalPointsImpact >= 0 ? "+" : ""}{m.referee.totalPointsImpact} pts</span>
                </>
              )}
              {!m.referee.statsEstimated && p.refAlert && <span className="ref-alert-tag">{alertLabel[p.refAlert] ?? p.refAlert}</span>}
            </div>
          </>
        )}
      </div>

      <div className="match-actions-col">
        <button
          className={`star-btn ${starred ? "active" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSlip(item);
          }}
          title={starred ? "Remove from slip" : "Add to slip"}
        >
          ★
        </button>
        <button className="icon-btn" style={{ width: 30, height: 30, fontSize: 13 }} aria-label="Open details">
          ›
        </button>
      </div>
    </div>
  );
}
