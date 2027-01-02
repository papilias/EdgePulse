export type Lang = "el" | "en";
export type Sport = "football" | "nba" | "euroleague";
export type TabId = "all" | "live" | "value" | "dropping" | "trends" | "fun" | "football" | "nba" | "euroleague" | "women" | "picks" | "referees" | "simulator" | "finished";

export interface StatLineDto {
  label: string;
  home: string;
  away: string;
}

export interface PlayerStatDto {
  name: string;
  team: string;
  primary: string;
  secondary: string;
  rating: string;
}

export interface InjuryDto {
  player: string;
  team: string;
  reason: string;
}

export interface LineupPlayerDto {
  name: string;
  number: number;
  pos: string;
  grid?: string;
}

export interface TeamLineupDto {
  team: string;
  formation: string;
  coach?: string;
  startXi: LineupPlayerDto[];
}

export interface SubstitutionDto {
  minute: number;
  team: string;
  playerOut: string;
  playerIn: string;
  playerOutNumber?: number;
  playerInNumber?: number;
}

export interface MatchCenterDto {
  matchId: string;
  sport: string;
  source: string;
  teamStats: StatLineDto[];
  players: PlayerStatDto[];
  injuries: InjuryDto[];
  lineups?: TeamLineupDto[];
  substitutions?: SubstitutionDto[];
}

export interface HitRateSportDto {
  sport: string;
  total: number;
  hits: number;
  pct: number;
}

export interface CalibrationBucketDto {
  label: string;
  total: number;
  hits: number;
  predictedPct: number;
  actualPct: number;
  diffPct: number;
}

export interface HitRateDto {
  totalFinished: number;
  bestPickHits: number;
  bestPickPct: number;
  winnerHits: number;
  winnerPct: number;
  bySport: HitRateSportDto[];
  clvTracked?: number;
  avgClvPct?: number;
  calibration?: CalibrationBucketDto[];
}

export interface BacktestResultDto {
  total: number;
  hits: number;
  hitRatePct: number;
  flatProfitUnits: number;
  roiPct: number;
  avgOdd: number;
}

export interface BetItemDto {
  id: number;
  matchId: string;
  matchup: string;
  league: string;
  pick: string;
  odd: number;
  stake: number;
  status: "open" | "won" | "lost";
  profit: number | null;
  placedAt: string;
}

export interface BetsResponseDto {
  bets: BetItemDto[];
  summary: {
    totalBets: number;
    settled: number;
    won: number;
    totalStaked: number;
    netProfit: number;
    roiPct: number;
    winRatePct: number;
  };
}

export interface EloDataDto {
  topTeams: { sport: string; team: string; elo: number; games: number }[];
  leagueBaselines: { sport: string; league: string; games: number; avgTotal: number; over25Pct: number; bttsPct: number }[];
}

export interface PerformanceDataDto {
  modelWeights: { sport: string; homeAdv: number; formWeight: number; o25Bias: number; bttsBias: number; sampleSize: number }[];
  leagueWeights?: { league: string; sport: string; homeAdv: number; o25Bias: number; bttsBias: number; sampleSize: number }[];
  brierScores?: { modelName: string; sampleSize: number; brierScore: number }[];
  aiLearningLog?: { category: string; summary: string; createdAt: string }[];
  aliasStats?: { total: number; resolved: number; pending: number };
  alertsPerf: { alertType: string; total: number; hits: number; hitRatePct: number; flatProfitUnits: number; roiPct: number }[];
  equityCurve: { date: string; matches: number; hitRatePct: number; avgClvPct?: number; betProfit: number; roiPct: number }[];
}

export interface ScoreDto {
  home: number;
  away: number;
}

export interface OriginDto {
  mode: string;
  fixtureSource: string;
  statsSource: string;
  refereeSource: string;
}

export interface RecentGameDto {
  date: string;
  opponent: string;
  venue: string;
  gf: number;
  ga: number;
  score: string;
  result: string;
  xg?: number;
  xga?: number;
  shots?: number;
  sot?: number;
  corners?: number;
  yc?: number;
  rc?: number;
  fouls?: number;
  poss?: number;
  reb?: number;
  ast?: number;
  tov?: number;
  fta?: number;
  fgPct?: number;
  tpPct?: number;
}

export interface TeamStatsDto {
  name: string;
  shortName: string;
  color: string;
  strength: number;
  form: string[];
  pointsPerGame: number;
  goalsForAvg: number;
  goalsAgainstAvg: number;
  xgForAvg: number;
  xgAgainstAvg: number;
  shotsAvg: number;
  sotAvg: number;
  cornersForAvg: number;
  cornersAgainstAvg: number;
  yellowAvg: number;
  redAvg: number;
  foulsAvg: number;
  possessionAvg: number;
  over25Pct: number;
  bttsPct: number;
  cleanSheetPct: number;
  ppg: number;
  oppPpg: number;
  ortg: number;
  drtg: number;
  netRtg: number;
  pace: number;
  rebAvg: number;
  astAvg: number;
  tovAvg: number;
  ftaAvg: number;
  fgPctAvg: number;
  threePctAvg: number;
  restDays: number;
  isB2B: boolean;
  overRatePct: number;
  last5?: RecentGameDto[];
  logoUrl?: string;
}

export interface RefRecentGameDto {
  date: string;
  fixture: string;
  score: string;
  fouls: number;
  yellows?: number;
  reds?: number;
  penalties?: number;
  fts?: number;
  techs?: number;
  totalPts?: number;
}

export interface RefereeDto {
  name: string;
  country: string;
  role: string;
  gamesOfficiated: number;
  foulsPerGame: number;
  homeWinPct: number;
  strictness: number;
  isEstimated: boolean;
  statsEstimated: boolean;
  recentGames: RefRecentGameDto[];
  assistants?: string[];
  fourthOfficial?: string;
  varOfficial?: string;
  yellowPerGame: number;
  redPerGame: number;
  penaltiesPerGame: number;
  leagueAvgYellow: number;
  drawPct: number;
  awayWinPct: number;
  over25Pct: number;
  bttsPct: number;
  crew?: string[];
  ftPerGame: number;
  techPerGame: number;
  totalPointsImpact: number;
  overPct: number;
  leagueAvgFouls: number;
}

export interface H2hDto {
  date: string;
  venue: string;
  homeScore: number;
  awayScore: number;
  cardsOrFouls: number;
}

export interface MatchDto {
  id: string;
  sport: Sport;
  league: string;
  leagueSlug: string;
  country: string;
  flag: string;
  tier: string;
  date: string;
  time: string;
  status: "live" | "upcoming" | "finished";
  minute?: string;
  score?: ScoreDto;
  venue: string;
  home: TeamStatsDto;
  away: TeamStatsDto;
  referee: RefereeDto;
  h2h: H2hDto[];
  origin: OriginDto;
}

export interface FairOddsDto {
  home: number;
  draw?: number | null;
  away: number;
}

export interface BestPickDto {
  category: string;
  label: string;
  shortLabel: string;
  prob: number;
  confidence: number;
  fairOdd: number;
  reason: string;
}

export interface ScoreProbDto {
  score: string;
  h: number;
  a: number;
  p: number;
}

export interface QuarterProjDto {
  q: string;
  home: number;
  away: number;
}

export interface AiAnalysisDto {
  matchId: string;
  mode: string;
  tag: string;
  confidenceAdjust: number;
  stakeMultiplier?: number;
  summary: string;
  bullets: string[];
  risks: string[];
  injuries: string[];
  verdict: string;
  updatedAt: string;
  cached: boolean;
}

export interface PredictionDto {
  sport: Sport;
  expectedHome: number;
  expectedAway: number;
  expectedTotal: number;
  homeProb: number;
  drawProb: number;
  awayProb: number;
  fairOdds: FairOddsDto;
  bestPick: BestPickDto;
  refAlert?: string;
  over15: number;
  over25: number;
  over35: number;
  bttsYes: number;
  bttsNo: number;
  expCorners: number;
  over95CornersProb: number;
  expYellows: number;
  over45CardsProb: number;
  expFouls: number;
  penProb: number;
  ahLine?: string;
  topScores?: ScoreProbDto[];
  matrix?: number[][];
  margin: number;
  marketLine: number;
  spreadLine?: string;
  overTotalProb: number;
  underTotalProb: number;
  expFts: number;
  quarters?: QuarterProjDto[];
}

export interface BookmakerOddDto {
  bookmaker: string;
  home?: number;
  draw?: number;
  away?: number;
  totalLine?: number;
  over?: number;
  under?: number;
}

export interface MarketOddsDto {
  homeOdd?: number;
  drawOdd?: number;
  awayOdd?: number;
  bestHomeBook?: string;
  bestAwayBook?: string;
  totalLine?: number;
  overOdd?: number;
  underOdd?: number;
  bookmakerCount: number;
  bestValuePct?: number;
  bestValueSide?: string;
  updatedAt: string;
  openingHomeOdd?: number;
  openingAwayOdd?: number;
  homeDropPct?: number;
  awayDropPct?: number;
  books?: BookmakerOddDto[];
  sharpBook?: string;
  sharpFairHome?: number;
  sharpFairDraw?: number;
  sharpFairAway?: number;
  sharpEdgePct?: number;
  sharpEdgeSide?: string;
}

export interface MatchWithPredictionDto {
  match: MatchDto;
  prediction: PredictionDto;
  marketOdds?: MarketOddsDto;
}

export interface ProviderDiagnosticDto {
  name: string;
  status: string;
  count: number;
  ms: number;
  detail: string;
}

export interface SlateResponseDto {
  date: string;
  mode: string;
  syncedAt: string;
  diagnostics: ProviderDiagnosticDto[];
  items: MatchWithPredictionDto[];
}

export interface ProviderSettings {
  apiFootballKey: string;
  footballDataKey: string;
  euroSeason: string;
  useFallback: boolean;
}

export interface SlipItem {
  id: string;
  matchup: string;
  league: string;
  pick: string;
  fairOdd: number;
  confidence: number;
  refNote: string;
}
