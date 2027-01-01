using System.ComponentModel.DataAnnotations;

namespace MatchPulse.Api.Models;

public sealed record ScoreDto(int Home, int Away);

public sealed record OriginDto(
    string Mode,
    string FixtureSource,
    string StatsSource,
    string RefereeSource
);

public sealed record RecentGameDto(
    string Date,
    string Opponent,
    string Venue,
    int Gf,
    int Ga,
    string Score,
    string Result,
    double? Xg = null,
    double? Xga = null,
    int? Shots = null,
    int? Sot = null,
    int? Corners = null,
    int? Yc = null,
    int? Rc = null,
    int? Fouls = null,
    int? Poss = null,
    int? Reb = null,
    int? Ast = null,
    int? Tov = null,
    int? Fta = null,
    double? FgPct = null,
    double? TpPct = null
);

public sealed record TeamStatsDto(
    string Name,
    string ShortName,
    string Color,
    int Strength,
    List<string> Form,
    // Football fields
    double PointsPerGame = 0,
    double GoalsForAvg = 0,
    double GoalsAgainstAvg = 0,
    double XgForAvg = 0,
    double XgAgainstAvg = 0,
    double ShotsAvg = 0,
    double SotAvg = 0,
    double CornersForAvg = 0,
    double CornersAgainstAvg = 0,
    double YellowAvg = 0,
    double RedAvg = 0,
    double FoulsAvg = 0,
    double PossessionAvg = 0,
    int Over25Pct = 0,
    int BttsPct = 0,
    int CleanSheetPct = 0,
    // Basketball fields
    double Ppg = 0,
    double OppPpg = 0,
    double Ortg = 0,
    double Drtg = 0,
    double NetRtg = 0,
    double Pace = 0,
    double RebAvg = 0,
    double AstAvg = 0,
    double TovAvg = 0,
    double FtaAvg = 0,
    double FgPctAvg = 0,
    double ThreePctAvg = 0,
    int RestDays = 2,
    bool IsB2B = false,
    int OverRatePct = 50,
    List<RecentGameDto>? Last5 = null,
    string? LogoUrl = null
);

public sealed record RefRecentGameDto(
    string Date,
    string Fixture,
    string Score,
    int Fouls,
    int? Yellows = null,
    int? Reds = null,
    int? Penalties = null,
    int? Fts = null,
    int? Techs = null,
    int? TotalPts = null
);

public sealed record RefereeDto(
    string Name,
    string Country,
    string Role,
    int GamesOfficiated,
    double FoulsPerGame,
    int HomeWinPct,
    int Strictness,
    bool IsEstimated,
    bool StatsEstimated,
    List<RefRecentGameDto> RecentGames,
    // Football
    List<string>? Assistants = null,
    string? FourthOfficial = null,
    string? VarOfficial = null,
    double YellowPerGame = 0,
    double RedPerGame = 0,
    double PenaltiesPerGame = 0,
    double LeagueAvgYellow = 4.4,
    int DrawPct = 25,
    int AwayWinPct = 30,
    int Over25Pct = 50,
    int BttsPct = 50,
    // Basketball
    List<string>? Crew = null,
    double FtPerGame = 0,
    double TechPerGame = 0,
    double TotalPointsImpact = 0,
    int OverPct = 50,
    double LeagueAvgFouls = 40.0
);

public sealed record H2hDto(string Date, string Venue, int HomeScore, int AwayScore, int CardsOrFouls);

public sealed record MatchDto(
    string Id,
    string Sport,
    string League,
    string LeagueSlug,
    string Country,
    string Flag,
    string Tier,
    string Date,
    string Time,
    string Status,
    string? Minute,
    ScoreDto? Score,
    string Venue,
    TeamStatsDto Home,
    TeamStatsDto Away,
    RefereeDto Referee,
    List<H2hDto> H2h,
    OriginDto Origin
);

public sealed record FairOddsDto(double Home, double? Draw, double Away);

public sealed record PickCandidateDto(
    string Category,
    string Label,
    string ShortLabel,
    double Prob,
    double Score,
    string Reason
);

public sealed record BestPickDto(
    string Category,
    string Label,
    string ShortLabel,
    double Prob,
    int Confidence,
    double FairOdd,
    string Reason
);

public sealed record ScoreProbDto(string Score, int H, int A, double P);

public sealed record QuarterProjDto(string Q, int Home, int Away);

public sealed record PredictionDto(
    string Sport,
    double ExpectedHome,
    double ExpectedAway,
    double ExpectedTotal,
    double HomeProb,
    double DrawProb,
    double AwayProb,
    FairOddsDto FairOdds,
    BestPickDto BestPick,
    List<PickCandidateDto> Candidates,
    string? RefAlert,
    // Football
    double Over15 = 0,
    double Over25 = 0,
    double Over35 = 0,
    double BttsYes = 0,
    double BttsNo = 0,
    double ExpCorners = 0,
    double Over95CornersProb = 0,
    double ExpYellows = 0,
    double Over45CardsProb = 0,
    double ExpFouls = 0,
    double PenProb = 0,
    string? AhLine = null,
    List<ScoreProbDto>? TopScores = null,
    double[][]? Matrix = null,
    // Basketball
    double Margin = 0,
    double MarketLine = 0,
    string? SpreadLine = null,
    double OverTotalProb = 0,
    double UnderTotalProb = 0,
    double ExpFts = 0,
    List<QuarterProjDto>? Quarters = null
);

public sealed record BookmakerOddDto(
    string Bookmaker,
    double? Home,
    double? Draw,
    double? Away,
    double? TotalLine,
    double? Over,
    double? Under
);

public sealed record MarketOddsDto(
    double? HomeOdd,
    double? DrawOdd,
    double? AwayOdd,
    string? BestHomeBook,
    string? BestAwayBook,
    double? TotalLine,
    double? OverOdd,
    double? UnderOdd,
    int BookmakerCount,
    double? BestValuePct,
    string? BestValueSide,
    string UpdatedAt,
    double? OpeningHomeOdd = null,
    double? OpeningAwayOdd = null,
    double? HomeDropPct = null,
    double? AwayDropPct = null,
    List<BookmakerOddDto>? Books = null,
    string? SharpBook = null,
    double? SharpFairHome = null,
    double? SharpFairDraw = null,
    double? SharpFairAway = null,
    double? SharpEdgePct = null,
    string? SharpEdgeSide = null
);

public sealed record MatchWithPredictionDto(
    MatchDto Match,
    PredictionDto Prediction,
    MarketOddsDto? MarketOdds = null
);

public sealed record ProviderDiagnosticDto(string Name, string Status, int Count, int Ms, string Detail);

public sealed record SlateResponseDto(
    string Date,
    string Mode,
    string SyncedAt,
    List<ProviderDiagnosticDto> Diagnostics,
    List<MatchWithPredictionDto> Items
);

public sealed record SimulateRequestDto(
    [Range(0, 100)] int FormWeight = 65,
    [Range(1.0, 1.25)] double HomeAdv = 1.12,
    [Range(0, 150)] int RefWeight = 100,
    string Lang = "el"
);

public sealed record ProviderStatusDto(
    bool EspnEnabled,
    bool EuroLeagueEnabled,
    bool ApiFootballConfigured,
    bool FootballDataConfigured,
    string EuroLeagueSeason
);

public sealed record AiAnalysisDto(
    string MatchId,
    string Mode,
    string Tag,
    int ConfidenceAdjust,
    string Summary,
    List<string> Bullets,
    List<string> Risks,
    List<string> Injuries,
    string Verdict,
    string UpdatedAt,
    bool Cached = false
);
