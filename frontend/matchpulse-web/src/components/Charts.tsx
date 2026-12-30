interface CompBarProps {
  label: string;
  homeVal: number;
  awayVal: number;
  suffix?: string;
}

export function CompBar({ label, homeVal, awayVal, suffix = "" }: CompBarProps) {
  const max = Math.max(homeVal, awayVal, 0.01);
  const hPct = Math.round((homeVal / max) * 100);
  const aPct = Math.round((awayVal / max) * 100);
  return (
    <div className="comp-row">
      <div className="comp-labels">
        <span className="comp-val">{homeVal}{suffix}</span>
        <span className="comp-label-center">{label}</span>
        <span className="comp-val">{awayVal}{suffix}</span>
      </div>
      <div className="comp-bar-wrap">
        <div className="comp-half left">
          <div className="comp-fill-home" style={{ width: `${hPct}%` }} />
        </div>
        <div className="comp-half">
          <div className="comp-fill-away" style={{ width: `${aPct}%` }} />
        </div>
      </div>
    </div>
  );
}

export interface RadarAxis {
  label: string;
  home: number;
  away: number;
  max: number;
}

export function RadarChart({ homeName, awayName, axes }: { homeName: string; awayName: string; axes: RadarAxis[] }) {
  const size = 260;
  const cx = size / 2;
  const cy = size / 2;
  const rad = 88;
  const n = axes.length;
  const angle = (i: number) => (Math.PI * 2 * i) / n - Math.PI / 2;

  const poly = (key: "home" | "away") =>
    axes
      .map((ax, i) => {
        const ratio = Math.max(0.08, Math.min(1, ax[key] / (ax.max || 1)));
        return `${(cx + Math.cos(angle(i)) * rad * ratio).toFixed(1)},${(cy + Math.sin(angle(i)) * rad * ratio).toFixed(1)}`;
      })
      .join(" ");

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
      <svg viewBox={`0 0 ${size} ${size}`} width="100%" style={{ maxWidth: 260 }}>
        {[0.25, 0.5, 0.75, 1].map((lvl) => (
          <polygon
            key={lvl}
            points={axes
              .map((_, i) => `${(cx + Math.cos(angle(i)) * rad * lvl).toFixed(1)},${(cy + Math.sin(angle(i)) * rad * lvl).toFixed(1)}`)
              .join(" ")}
            fill="none"
            stroke="#1e2a3f"
            strokeWidth={1}
          />
        ))}
        {axes.map((ax, i) => (
          <g key={ax.label}>
            <line
              x1={cx}
              y1={cy}
              x2={(cx + Math.cos(angle(i)) * rad).toFixed(1)}
              y2={(cy + Math.sin(angle(i)) * rad).toFixed(1)}
              stroke="#1e2a3f"
              strokeWidth={1}
            />
            <text
              x={(cx + Math.cos(angle(i)) * (rad + 22)).toFixed(1)}
              y={(cy + Math.sin(angle(i)) * (rad + 18)).toFixed(1)}
              fill="#94a3b8"
              fontSize={10}
              fontWeight={600}
              textAnchor="middle"
              dominantBaseline="middle"
            >
              {ax.label}
            </text>
          </g>
        ))}
        <polygon points={poly("home")} fill="rgba(16,185,129,0.22)" stroke="#10b981" strokeWidth={2} />
        <polygon points={poly("away")} fill="rgba(56,189,248,0.20)" stroke="#38bdf8" strokeWidth={2} />
      </svg>
      <div style={{ display: "flex", gap: 14, fontSize: 11.5, color: "#94a3b8" }}>
        <span>
          <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, background: "#10b981", marginRight: 5 }} />
          {homeName}
        </span>
        <span>
          <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, background: "#38bdf8", marginRight: 5 }} />
          {awayName}
        </span>
      </div>
    </div>
  );
}

export function StrictnessGauge({ score, label }: { score: number; label: string }) {
  const val = Math.max(0, Math.min(100, score));
  const r = 46;
  const c = Math.PI * r;
  const dash = (val / 100) * c;
  const color = val >= 72 ? "#ef4444" : val >= 52 ? "#f59e0b" : "#10b981";
  return (
    <svg viewBox="0 0 120 74" width={136}>
      <path d="M 14 62 A 46 46 0 0 1 106 62" fill="none" stroke="#1e2a3f" strokeWidth={10} strokeLinecap="round" />
      <path
        d="M 14 62 A 46 46 0 0 1 106 62"
        fill="none"
        stroke={color}
        strokeWidth={10}
        strokeLinecap="round"
        strokeDasharray={`${dash.toFixed(1)} ${c.toFixed(1)}`}
      />
      <text x={60} y={53} textAnchor="middle" fill="#f1f5f9" fontFamily="JetBrains Mono, monospace" fontSize={22} fontWeight={700}>
        {val}
      </text>
      <text x={60} y={68} textAnchor="middle" fill={color} fontSize={9.5} fontWeight={700}>
        {label}
      </text>
    </svg>
  );
}

export function ScoreHeatmap({ matrix, homeShort, awayShort }: { matrix: number[][]; homeShort: string; awayShort: string }) {
  const maxP = Math.max(...matrix.flat(), 0.1);
  return (
    <div className="heatmap-wrap">
      <table className="heatmap-table">
        <thead>
          <tr>
            <th>{homeShort} \ {awayShort}</th>
            {[0, 1, 2, 3, 4, 5].map((j) => (
              <th key={j}>{j}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <tr key={i}>
              <th>{i}</th>
              {[0, 1, 2, 3, 4, 5].map((j) => {
                const p = matrix[i]?.[j] ?? 0;
                const intensity = Math.min(1, p / maxP);
                return (
                  <td
                    key={j}
                    title={`${i}-${j}: ${(p * 100).toFixed(1)}%`}
                    style={{
                      background: `rgba(16, 185, 129, ${(0.06 + intensity * 0.62).toFixed(2)})`,
                      color: intensity > 0.55 ? "#031317" : "#e2e8f0"
                    }}
                  >
                    {(p * 100).toFixed(1)}%
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
