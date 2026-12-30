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
  const combined = items.reduce((acc, s) => acc * s.fairOdd, 1);
  const avgConf = items.length ? Math.round(items.reduce((acc, s) => acc + s.confidence, 0) / items.length) : 0;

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
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
                  <span className="pick-badge high" style={{ padding: "3px 8px", fontSize: 11.5 }}>{s.pick}</span>
                  <span style={{ fontFamily: "var(--mono)", fontSize: 12 }}>@{s.fairOdd.toFixed(2)} • {s.confidence}%</span>
                </div>
              </div>
            ))
          )}
        </div>
        {items.length > 0 && (
          <div className="slip-footer">
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 6 }}>
              <span style={{ color: "var(--text-secondary)" }}>{t(lang, "slipCombined")}</span>
              <strong style={{ fontFamily: "var(--mono)", color: "var(--accent)" }}>{combined.toFixed(2)}</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 12 }}>
              <span style={{ color: "var(--text-secondary)" }}>{t(lang, "slipAvgConf")}</span>
              <strong style={{ fontFamily: "var(--mono)", color: "var(--football)" }}>{avgConf}%</strong>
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
