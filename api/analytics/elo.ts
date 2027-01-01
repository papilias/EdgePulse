/* eslint-disable @typescript-eslint/no-explicit-any */
import { getSql } from "../_lib/db.js";
import { ensureLearningTables } from "../_lib/learning.js";

export default async function handler(_req: any, res: any) {
  const sql = getSql();
  if (!sql) return res.status(200).json({ topTeams: [], leagueBaselines: [] });
  await ensureLearningTables();

  const [topTeams, leagueBaselines] = await Promise.all([
    sql`SELECT "Sport","TeamName","Elo","Games" FROM team_elo ORDER BY "Elo" DESC LIMIT 20`,
    sql`SELECT "Sport","League","Games","AvgTotal","Over25Pct","BttsPct" FROM league_baselines ORDER BY "Games" DESC LIMIT 20`
  ]);

  return res.status(200).json({
    topTeams: topTeams.map((t: any) => ({ sport: t.Sport, team: t.TeamName, elo: Number(t.Elo), games: Number(t.Games) })),
    leagueBaselines: leagueBaselines.map((l: any) => ({
      sport: l.Sport, league: l.League, games: Number(l.Games),
      avgTotal: Number(l.AvgTotal), over25Pct: Number(l.Over25Pct), bttsPct: Number(l.BttsPct)
    }))
  });
}
