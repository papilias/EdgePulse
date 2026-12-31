import type { SubstitutionDto, TeamLineupDto } from "../types";

function shortSurname(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  const last = parts[parts.length - 1] ?? fullName;
  return last.length > 10 ? `${last.slice(0, 9)}.` : last;
}

function applySubs(lineup: TeamLineupDto, subs: SubstitutionDto[]) {
  const teamSubs = subs.filter((s) => s.team.toLowerCase() === lineup.team.toLowerCase());
  const replacedBy = new Map<string, string>();
  for (const s of teamSubs) {
    replacedBy.set(s.playerOut.toLowerCase(), s.playerIn);
  }
  return lineup.startXi.map((pl) => {
    let curName = pl.name;
    let isSub = false;
    let guard = 0;
    while (replacedBy.has(curName.toLowerCase()) && guard < 5) {
      curName = replacedBy.get(curName.toLowerCase())!;
      isSub = true;
      guard++;
    }
    return { ...pl, name: curName, isSub };
  });
}

function plotPlayers(lineup: TeamLineupDto, subs: SubstitutionDto[], isHome: boolean) {
  const activeXi = applySubs(lineup, subs);
  const byRow = new Map<number, typeof activeXi>();
  for (const p of activeXi) {
    const row = p.grid ? Number(p.grid.split(":")[0]) || 1 : 1;
    const arr = byRow.get(row) ?? [];
    arr.push(p);
    byRow.set(row, arr);
  }
  const rows = [...byRow.keys()].sort((a, b) => a - b);
  const maxRow = Math.max(1, rows.length);
  const nodes: { x: number; y: number; num: number; name: string; pos: string; isSub: boolean }[] = [];

  rows.forEach((rowKey, rIdx) => {
    const list = byRow.get(rowKey) ?? [];
    const fracX = maxRow === 1 ? 0.5 : rIdx / (maxRow - 1);
    const x = isHome ? 45 + fracX * 260 : 655 - fracX * 260;
    list.forEach((pl, i) => {
      const y = ((i + 1) / (list.length + 1)) * 370 + 15;
      nodes.push({ x, y, num: pl.number, name: shortSurname(pl.name), pos: pl.pos, isSub: pl.isSub });
    });
  });
  return nodes;
}

export function PitchLineups({
  lineups,
  substitutions = [],
  homeColor,
  awayColor
}: {
  lineups: TeamLineupDto[];
  substitutions?: SubstitutionDto[];
  homeColor: string;
  awayColor: string;
}) {
  if (!lineups || lineups.length === 0) return null;
  const home = lineups[0];
  const away = lineups[1];
  const hNodes = home ? plotPlayers(home, substitutions, true) : [];
  const aNodes = away ? plotPlayers(away, substitutions, false) : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="panel">
        <h4 className="panel-title">
          <span>Ενδεκάδες & Γήπεδο</span>
          <span style={{ fontSize: 11.5, color: "var(--text-secondary)", fontWeight: 500 }}>
            {home?.formation}{away ? ` vs ${away.formation}` : ""}
          </span>
        </h4>
        <svg viewBox="0 0 700 400" style={{ width: "100%", borderRadius: 12, background: "linear-gradient(90deg, #0b3d2c 0%, #0e4a35 50%, #0b3d2c 100%)", border: "1px solid color-mix(in oklab, var(--accent) 35%, transparent)" }}>
          <rect x="12" y="12" width="676" height="376" rx="6" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="2" />
          <line x1="350" y1="12" x2="350" y2="388" stroke="rgba(255,255,255,0.28)" strokeWidth="2" />
          <circle cx="350" cy="200" r="52" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="2" />
          <circle cx="350" cy="200" r="3" fill="rgba(255,255,255,0.5)" />
          <rect x="12" y="102" width="96" height="196" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="2" />
          <rect x="592" y="102" width="96" height="196" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="2" />
          <rect x="12" y="148" width="32" height="104" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.5" />
          <rect x="656" y="148" width="32" height="104" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.5" />

          {hNodes.map((n, i) => (
            <g key={`h-${i}`} transform={`translate(${n.x},${n.y})`}>
              <circle r="15" fill={homeColor || "#10b981"} stroke={n.isSub ? "#34d399" : "#ffffff"} strokeWidth={n.isSub ? 2.6 : 1.8} />
              <text y="4" textAnchor="middle" fill="#fff" fontSize="10" fontWeight="700">{n.isSub ? "⇄" : n.num}</text>
              <text y="28" textAnchor="middle" fill={n.isSub ? "#6ee7b7" : "#f1f5f9"} fontSize="9.5" fontWeight="600">{n.name}</text>
            </g>
          ))}

          {aNodes.map((n, i) => (
            <g key={`a-${i}`} transform={`translate(${n.x},${n.y})`}>
              <circle r="15" fill={awayColor || "#38bdf8"} stroke={n.isSub ? "#34d399" : "#ffffff"} strokeWidth={n.isSub ? 2.6 : 1.8} />
              <text y="4" textAnchor="middle" fill="#fff" fontSize="10" fontWeight="700">{n.isSub ? "⇄" : n.num}</text>
              <text y="28" textAnchor="middle" fill={n.isSub ? "#6ee7b7" : "#f1f5f9"} fontSize="9.5" fontWeight="600">{n.name}</text>
            </g>
          ))}
        </svg>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--text-secondary)", marginTop: 8, flexWrap: "wrap", gap: 6 }}>
          <span>{home?.team}{home?.coach ? ` • Coach: ${home.coach}` : ""}</span>
          <span>{away?.team}{away?.coach ? ` • Coach: ${away.coach}` : ""}</span>
        </div>
      </div>

      {substitutions.length > 0 && (
        <div className="panel">
          <h4 className="panel-title">Αλλαγές Αγώνα ({substitutions.length})</h4>
          <table className="data-table">
            <thead><tr><th>Λεπτό</th><th>Ομάδα</th><th>Εκτός</th><th>Εντός</th></tr></thead>
            <tbody>
              {substitutions.map((s, i) => (
                <tr key={i}>
                  <td style={{ fontFamily: "var(--mono)", color: "var(--primary-glow)" }}>{s.minute}&apos;</td>
                  <td style={{ color: "var(--text-secondary)" }}>{s.team}</td>
                  <td style={{ color: "#f87171" }}>↓ {s.playerOut}</td>
                  <td style={{ color: "#34d399" }}>↑ {s.playerIn}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
