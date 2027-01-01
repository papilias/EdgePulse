using System.Globalization;
using System.Text.RegularExpressions;
using MatchPulse.Api.Models;

namespace MatchPulse.Api.Services;

public sealed record LeagueMeta(string Slug, string Name, string Country, string Flag, string Tier);

public static partial class DataCatalog
{
    private static readonly string[] BadgePalette =
    [
        "#059669", "#0284c7", "#dc2626", "#7c3aed", "#d97706",
        "#0d9488", "#2563eb", "#be123c", "#4f46e5", "#ea580c", "#15803d", "#334155"
    ];

    public static readonly IReadOnlyList<LeagueMeta> SoccerLeagues =
    [
        new("uefa.champions", "UEFA Champions League", "Europe", "🇪🇺", "UCL"),
        new("uefa.europa", "UEFA Europa League", "Europe", "🇪🇺", "UEL"),
        new("uefa.europa.conf", "UEFA Conference League", "Europe", "🇪🇺", "UECL"),
        new("gre.1", "Super League Greece", "Greece", "🇬🇷", "Div 1"),
        new("eng.1", "Premier League", "England", "🏴", "Div 1"),
        new("eng.2", "EFL Championship", "England", "🏴", "Div 2"),
        new("eng.3", "EFL League One", "England", "🏴", "Div 3"),
        new("eng.4", "EFL League Two", "England", "🏴", "Div 4"),
        new("esp.1", "La Liga", "Spain", "🇪🇸", "Div 1"),
        new("esp.2", "La Liga 2", "Spain", "🇪🇸", "Div 2"),
        new("ita.1", "Serie A", "Italy", "🇮🇹", "Div 1"),
        new("ita.2", "Serie B", "Italy", "🇮🇹", "Div 2"),
        new("ger.1", "Bundesliga", "Germany", "🇩🇪", "Div 1"),
        new("ger.2", "2. Bundesliga", "Germany", "🇩🇪", "Div 2"),
        new("fra.1", "Ligue 1", "France", "🇫🇷", "Div 1"),
        new("fra.2", "Ligue 2", "France", "🇫🇷", "Div 2"),
        new("por.1", "Primeira Liga", "Portugal", "🇵🇹", "Div 1"),
        new("ned.1", "Eredivisie", "Netherlands", "🇳🇱", "Div 1"),
        new("tur.1", "Süper Lig", "Turkey", "🇹🇷", "Div 1"),
        new("bel.1", "Belgian Pro League", "Belgium", "🇧🇪", "Div 1"),
        new("sco.1", "Scottish Premiership", "Scotland", "🏴", "Div 1"),
        new("pol.1", "Ekstraklasa", "Poland", "🇵🇱", "Div 1"),
        new("bra.1", "Brasileirão Série A", "Brazil", "🇧🇷", "Div 1"),
        new("arg.1", "Liga Profesional", "Argentina", "🇦🇷", "Div 1"),
        new("mex.1", "Liga MX", "Mexico", "🇲🇽", "Div 1"),
        new("usa.1", "MLS", "USA", "🇺🇸", "Div 1"),
        new("jpn.1", "J1 League", "Japan", "🇯🇵", "Div 1"),
        new("aus.1", "A-League Men", "Australia", "🇦🇺", "Div 1"),
        new("ksa.1", "Saudi Pro League", "Saudi Arabia", "🇸🇦", "Div 1"),
        new("rsa.1", "South African Premiership", "South Africa", "🇿🇦", "Div 1")
    ];

    public static readonly IReadOnlyDictionary<string, string> CountryFlags = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        ["Greece"] = "🇬🇷", ["England"] = "🏴", ["Spain"] = "🇪🇸", ["Italy"] = "🇮🇹", ["Germany"] = "🇩🇪",
        ["France"] = "🇫🇷", ["Portugal"] = "🇵🇹", ["Netherlands"] = "🇳🇱", ["Turkey"] = "🇹🇷", ["Belgium"] = "🇧🇪",
        ["Scotland"] = "🏴", ["Wales"] = "🏴", ["Northern Ireland"] = "🇬🇧", ["Ireland"] = "🇮🇪",
        ["Austria"] = "🇦🇹", ["Switzerland"] = "🇨🇭", ["Denmark"] = "🇩🇰", ["Sweden"] = "🇸🇪", ["Norway"] = "🇳🇴",
        ["Finland"] = "🇫🇮", ["Iceland"] = "🇮🇸", ["Poland"] = "🇵🇱", ["Czech Republic"] = "🇨🇿", ["Czechia"] = "🇨🇿",
        ["Slovakia"] = "🇸🇰", ["Hungary"] = "🇭🇺", ["Romania"] = "🇷🇴", ["Bulgaria"] = "🇧🇬", ["Croatia"] = "🇭🇷",
        ["Serbia"] = "🇷🇸", ["Slovenia"] = "🇸🇮", ["Bosnia and Herzegovina"] = "🇧🇦", ["Montenegro"] = "🇲🇪",
        ["Albania"] = "🇦🇱", ["North Macedonia"] = "🇲🇰", ["Cyprus"] = "🇨🇾", ["Ukraine"] = "🇺🇦", ["Russia"] = "🇷🇺",
        ["Israel"] = "🇮🇱", ["Georgia"] = "🇬🇪", ["Armenia"] = "🇦🇲", ["Azerbaijan"] = "🇦🇿", ["Kazakhstan"] = "🇰🇿",
        ["Malta"] = "🇲🇹", ["Luxembourg"] = "🇱🇺", ["Estonia"] = "🇪🇪", ["Latvia"] = "🇱🇻", ["Lithuania"] = "🇱🇹",
        ["Brazil"] = "🇧🇷", ["Argentina"] = "🇦🇷", ["Uruguay"] = "🇺🇾", ["Chile"] = "🇨🇱", ["Colombia"] = "🇨🇴",
        ["Peru"] = "🇵🇪", ["Ecuador"] = "🇪🇨", ["Paraguay"] = "🇵🇾", ["Bolivia"] = "🇧🇴", ["Venezuela"] = "🇻🇪",
        ["Mexico"] = "🇲🇽", ["USA"] = "🇺🇸", ["Canada"] = "🇨🇦", ["Costa Rica"] = "🇨🇷", ["Jamaica"] = "🇯🇲",
        ["Japan"] = "🇯🇵", ["South Korea"] = "🇰🇷", ["China"] = "🇨🇳", ["Australia"] = "🇦🇺", ["New Zealand"] = "🇳🇿",
        ["Saudi Arabia"] = "🇸🇦", ["UAE"] = "🇦🇪", ["United Arab Emirates"] = "🇦🇪", ["Qatar"] = "🇶🇦",
        ["Bahrain"] = "🇧🇭", ["Kuwait"] = "🇰🇼", ["Oman"] = "🇴🇲", ["Jordan"] = "🇯🇴", ["Iraq"] = "🇮🇶",
        ["Iran"] = "🇮🇷", ["Syria"] = "🇸🇾", ["India"] = "🇮🇳", ["Thailand"] = "🇹🇭", ["Indonesia"] = "🇮🇩",
        ["Egypt"] = "🇪🇬", ["Morocco"] = "🇲🇦", ["Tunisia"] = "🇹🇳", ["Algeria"] = "🇩🇿", ["Nigeria"] = "🇳🇬",
        ["Ghana"] = "🇬🇭", ["Senegal"] = "🇸🇳", ["Tanzania"] = "🇹🇿", ["Kenya"] = "🇰🇪", ["South Africa"] = "🇿🇦",
        ["Europe"] = "🇪🇺", ["South America"] = "🌎", ["World"] = "🌐"
    };

    [GeneratedRegex(@"\b(FC|CF|AC|AS|SC|CD|UD|FK|SK|AKTOR|BC|United|City|Town|Club)\b", RegexOptions.IgnoreCase)]
    private static partial Regex StripTokensRegex();

    public static string GetFlag(string country)
    {
        if (string.IsNullOrWhiteSpace(country)) return "🌐";
        if (CountryFlags.TryGetValue(country, out var f)) return f;
        var norm = country.Replace('-', ' ').Trim();
        return CountryFlags.TryGetValue(norm, out f) ? f : "🌐";
    }

    public static string InferTier(string leagueName, string? country = null)
    {
        var n = (leagueName ?? "").ToLowerInvariant();
        if (n.Contains("champions league") && !n.Contains("women")) return "UCL";
        if (n.Contains("europa league")) return "UEL";
        if (n.Contains("conference league")) return "UECL";
        if (n.Contains("women") || n.Contains("femin") || n.Contains("femen")) return "Women";
        if (n.Contains("u19") || n.Contains("u20") || n.Contains("u21") || n.Contains("u23") || n.Contains("youth") || n.Contains("reserve")) return "Youth";
        if (n.Contains("friendly") || n.Contains("friendlies")) return "Friendly";
        if (n.Contains("cup") || n.Contains("copa") || n.Contains("taça") || n.Contains("taca") || n.Contains("coupe") || n.Contains("pokal") || n.Contains("coppa") || n.Contains("kypello")) return "Cup";
        if (n.Contains("league four") || n.Contains("div 4") || n.Contains("division 4") || n.Contains("4.")) return "Div 4";
        if (n.Contains("league one") || n.Contains("div 3") || n.Contains("division 3") || n.Contains("serie c") || n.Contains("3. liga") || n.Contains("liga 3") || n.Contains("national")) return "Div 3";
        if (n.Contains("championship") || n.Contains("division 2") || n.Contains("div 2") || n.Contains("divisie") || n.Contains("serie b") || n.Contains("la liga 2") || n.Contains("segunda") || n.Contains("ligue 2") || n.Contains("2. bundesliga") || n.Contains("super league 2") || n.Contains("liga 2") || n.Contains("first division") || n.Contains("1. division") || n.Contains("eerste") || n.Contains("challenger")) return "Div 2";
        if (n.Contains("premier") || n.Contains("la liga") || n.Contains("primera") || n.Contains("serie a") || n.Contains("bundesliga") || n.Contains("ligue 1") || n.Contains("eredivisie") || n.Contains("primeira") || n.Contains("super league") || n.Contains("süper lig") || n.Contains("super lig") || n.Contains("pro league") || n.Contains("premiership") || n.Contains("ekstraklasa") || n.Contains("mls") || n.Contains("liga mx") || n.Contains("brasileir") || n.Contains("division 1") || n.Contains("div 1") || n.Contains("a-league")) return "Div 1";
        return "Div 1";
    }

    public static string GetColor(string name) =>
        BadgePalette[(int)(DeterministicRng.Hash(name) % (uint)BadgePalette.Length)];

    public static string Abbr(string name)
    {
        var clean = StripTokensRegex().Replace(name, "").Trim();
        var src = string.IsNullOrEmpty(clean) ? name : clean;
        var parts = src.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length >= 2)
        {
            var third = parts.Length >= 3 ? parts[2][0].ToString() : string.Empty;
            var res = $"{parts[0][0]}{parts[1][0]}{third}".ToUpperInvariant();
            return res.Length > 3 ? res[..3] : res;
        }
        return (src.Length >= 3 ? src[..3] : src).ToUpperInvariant();
    }

    public static string InferCountry(string slug)
    {
        if (string.IsNullOrEmpty(slug)) return "World";
        var prefix = slug.Split('.')[0].ToLowerInvariant();
        return prefix switch
        {
            "gre" => "Greece", "eng" => "England", "esp" => "Spain", "ita" => "Italy",
            "ger" => "Germany", "fra" => "France", "por" => "Portugal", "ned" => "Netherlands",
            "tur" => "Turkey", "bel" => "Belgium", "sco" => "Scotland", "aut" => "Austria",
            "sui" => "Switzerland", "den" => "Denmark", "swe" => "Sweden", "nor" => "Norway",
            "pol" => "Poland", "bra" => "Brazil", "arg" => "Argentina", "mex" => "Mexico",
            "usa" => "USA", "jpn" => "Japan", "aus" => "Australia", "ksa" => "Saudi Arabia",
            "rsa" => "South Africa", "uefa" => "Europe", "conmebol" => "South America",
            _ => "World"
        };
    }

    public static LeagueMeta ResolveLeague(string slug, string? fallbackName = null)
    {
        var found = SoccerLeagues.FirstOrDefault(l => string.Equals(l.Slug, slug, StringComparison.OrdinalIgnoreCase));
        if (found is not null) return found;
        var country = InferCountry(slug);
        var tier = slug.EndsWith(".2", StringComparison.OrdinalIgnoreCase) ? "Div 2"
            : slug.EndsWith(".3", StringComparison.OrdinalIgnoreCase) ? "Div 3"
            : slug.EndsWith(".4", StringComparison.OrdinalIgnoreCase) ? "Div 4"
            : "Div 1";
        return new LeagueMeta(slug, fallbackName ?? slug.ToUpperInvariant(), country, GetFlag(country), tier);
    }

    private static string MinusDays(string dateStr, int days)
    {
        var dt = DateOnly.ParseExact(dateStr, "yyyy-MM-dd", CultureInfo.InvariantCulture);
        return dt.AddDays(-days).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }

    private static double R1(double v) => Math.Round(v, 1);
    private static double R2(double v) => Math.Round(v, 2);

    public static TeamStatsDto BuildNeutralFootballTeam(string name, int strength = 74) =>
        new(
            Name: name, ShortName: Abbr(name), Color: GetColor(name), Strength: strength, Form: [],
            PointsPerGame: 1.35, GoalsForAvg: 1.35, GoalsAgainstAvg: 1.30,
            XgForAvg: 1.35, XgAgainstAvg: 1.30,
            Over25Pct: 50, BttsPct: 50, CleanSheetPct: 25,
            Last5: []
        );

    public static TeamStatsDto BuildNeutralBasketballTeam(string name, string sport, int strength = 78)
    {
        var isNba = sport == "nba";
        var pace = isNba ? 99.5 : 70.5;
        const double ortg = 112.0;
        const double drtg = 112.0;
        var ppg = R1((ortg / 100.0) * pace);
        return new TeamStatsDto(
            Name: name, ShortName: Abbr(name), Color: GetColor(name), Strength: strength, Form: [],
            FoulsAvg: isNba ? 19.5 : 20.5,
            Ppg: ppg, OppPpg: ppg, Ortg: ortg, Drtg: drtg, NetRtg: 0, Pace: pace,
            RestDays: 2, IsB2B: false, OverRatePct: 50,
            Last5: []
        );
    }

    public static TeamStatsDto BuildFootballTeam(string name, int strength, IReadOnlyList<string> opps, string dateStr, DeterministicRng rng)
    {
        var last5 = new List<RecentGameDto>(5);
        var form = new List<string>(5);
        double gfSum = 0, gaSum = 0, xgSum = 0, xgaSum = 0, shotsSum = 0, sotSum = 0;
        double corSum = 0, corAgSum = 0, ycSum = 0, rcSum = 0, foulsSum = 0, possSum = 0;
        int over25 = 0, btts = 0, cs = 0, pts = 0;

        for (var i = 0; i < 5; i++)
        {
            var opp = opps.Count > 0 ? opps[(int)((DeterministicRng.Hash(name) + (uint)(i * 3)) % (uint)opps.Count)] : "Rival FC";
            var isHome = i % 2 == 0;
            var attBias = (strength / 78.0) * (isHome ? 1.15 : 0.94);
            var defBias = (78.0 / strength) * (isHome ? 0.9 : 1.08);
            var xg = R2(Math.Max(0.45, (0.95 + rng.NextDouble() * 1.45) * attBias));
            var xga = R2(Math.Max(0.35, (0.85 + rng.NextDouble() * 1.25) * defBias));
            var gf = Math.Max(0, (int)Math.Round(xg + (rng.NextDouble() - 0.45) * 1.4));
            var ga = Math.Max(0, (int)Math.Round(xga + (rng.NextDouble() - 0.5) * 1.3));
            var shots = Math.Max(5, (int)Math.Round(8 + xg * 5.2 + rng.NextDouble() * 5));
            var sot = Math.Max(1, Math.Min(shots - 1, (int)Math.Round(shots * (0.33 + rng.NextDouble() * 0.14))));
            var corners = Math.Max(1, (int)Math.Round(3 + xg * 2.1 + rng.NextDouble() * 3.5));
            var cornersAg = Math.Max(1, (int)Math.Round(2.5 + xga * 1.9 + rng.NextDouble() * 3));
            var yc = Math.Max(0, (int)Math.Round(1.1 + rng.NextDouble() * 2.6));
            var rc = rng.NextDouble() < 0.08 ? 1 : 0;
            var fouls = (int)Math.Round(9 + rng.NextDouble() * 7);
            var poss = Math.Clamp((int)Math.Round(44 + (strength - 70) * 0.9 + (isHome ? 3 : -2) + (rng.NextDouble() - 0.5) * 10), 32, 72);

            var res = gf > ga ? "W" : gf == ga ? "D" : "L";
            form.Add(res);
            pts += res == "W" ? 3 : res == "D" ? 1 : 0;
            gfSum += gf; gaSum += ga; xgSum += xg; xgaSum += xga;
            shotsSum += shots; sotSum += sot; corSum += corners; corAgSum += cornersAg;
            ycSum += yc; rcSum += rc; foulsSum += fouls; possSum += poss;
            if (gf + ga >= 3) over25++;
            if (gf > 0 && ga > 0) btts++;
            if (ga == 0) cs++;

            last5.Add(new RecentGameDto(
                Date: MinusDays(dateStr, 4 + i * 5),
                Opponent: string.Equals(opp, name, StringComparison.OrdinalIgnoreCase) ? "Athletic Club" : opp,
                Venue: isHome ? "H" : "A",
                Gf: gf, Ga: ga, Score: $"{gf}-{ga}", Result: res,
                Xg: xg, Xga: xga, Shots: shots, Sot: sot, Corners: corners, Yc: yc, Rc: rc, Fouls: fouls, Poss: poss
            ));
        }

        return new TeamStatsDto(
            Name: name, ShortName: Abbr(name), Color: GetColor(name), Strength: strength, Form: form,
            PointsPerGame: R2(pts / 5.0), GoalsForAvg: R2(gfSum / 5.0), GoalsAgainstAvg: R2(gaSum / 5.0),
            XgForAvg: R2(xgSum / 5.0), XgAgainstAvg: R2(xgaSum / 5.0), ShotsAvg: R1(shotsSum / 5.0), SotAvg: R1(sotSum / 5.0),
            CornersForAvg: R1(corSum / 5.0), CornersAgainstAvg: R1(corAgSum / 5.0), YellowAvg: R2(ycSum / 5.0), RedAvg: R2(rcSum / 5.0),
            FoulsAvg: R1(foulsSum / 5.0), PossessionAvg: R1(possSum / 5.0), Over25Pct: over25 * 20, BttsPct: btts * 20, CleanSheetPct: cs * 20,
            Last5: last5
        );
    }

    public static RefereeDto BuildFootballRef(
        string name, string country, double leagueAvgY, string dateStr, DeterministicRng rng,
        double? ycOverride = null, double? rcOverride = null, double? foulsOverride = null, double? pensOverride = null,
        List<string>? assistants = null, string? fourth = null, string? varOff = null,
        bool isEstimated = false, bool statsEstimated = false)
    {
        if (isEstimated || statsEstimated)
        {
            return new RefereeDto(
                Name: name, Country: country, Role: "Main Referee",
                GamesOfficiated: 0,
                FoulsPerGame: foulsOverride ?? 23.5,
                HomeWinPct: 45, Strictness: 50,
                IsEstimated: isEstimated, StatsEstimated: true, RecentGames: [],
                Assistants: assistants ?? [],
                FourthOfficial: fourth,
                VarOfficial: varOff,
                YellowPerGame: ycOverride ?? leagueAvgY,
                RedPerGame: rcOverride ?? 0.18,
                PenaltiesPerGame: pensOverride ?? 0.26,
                LeagueAvgYellow: leagueAvgY,
                DrawPct: 26, AwayWinPct: 29,
                Over25Pct: 50, BttsPct: 52
            );
        }

        var yc = ycOverride ?? R2(leagueAvgY * (0.78 + rng.NextDouble() * 0.55));
        var rc = rcOverride ?? R2(0.1 + rng.NextDouble() * 0.28);
        var fouls = foulsOverride ?? R1(20 + yc * 1.9 + rng.NextDouble() * 3.5);
        var pens = pensOverride ?? R2(0.2 + rng.NextDouble() * 0.34);
        var strict = Math.Clamp((int)Math.Round((yc / 6.2) * 65 + (rc / 0.45) * 20 + (pens / 0.6) * 15), 22, 96);
        var hw = (int)Math.Round(38 + rng.NextDouble() * 18);
        var dr = (int)Math.Round(21 + rng.NextDouble() * 11);
        var aw = Math.Max(12, 100 - hw - dr);

        var rec = new List<RefRecentGameDto>(5);
        for (var i = 0; i < 5; i++)
        {
            rec.Add(new RefRecentGameDto(
                Date: MinusDays(dateStr, 5 + i * 7),
                Fixture: $"Matchday #{Math.Max(1, 22 - i)}",
                Score: $"{rng.NextInt(4)}-{rng.NextInt(3)}",
                Fouls: (int)Math.Round(fouls + (rng.NextDouble() - 0.5) * 7),
                Yellows: Math.Max(1, (int)Math.Round(yc + (rng.NextDouble() - 0.5) * 3.2)),
                Reds: rng.NextDouble() < rc ? 1 : 0,
                Penalties: rng.NextDouble() < pens ? 1 : 0
            ));
        }

        return new RefereeDto(
            Name: name, Country: country, Role: "Main Referee",
            GamesOfficiated: (int)Math.Round(14 + rng.NextDouble() * 24),
            FoulsPerGame: fouls, HomeWinPct: hw, Strictness: strict,
            IsEstimated: isEstimated, StatsEstimated: statsEstimated, RecentGames: rec,
            Assistants: assistants ?? ["Asst. Ref 1", "Asst. Ref 2"],
            FourthOfficial: fourth ?? "4th Official",
            VarOfficial: varOff ?? "VAR Official",
            YellowPerGame: yc, RedPerGame: rc, PenaltiesPerGame: pens, LeagueAvgYellow: leagueAvgY,
            DrawPct: dr, AwayWinPct: aw,
            Over25Pct: (int)Math.Round(42 + rng.NextDouble() * 26),
            BttsPct: (int)Math.Round(44 + rng.NextDouble() * 24)
        );
    }

    public static TeamStatsDto BuildBasketballTeam(string name, int strength, string sport, IReadOnlyList<string> opps, string dateStr, DeterministicRng rng)
    {
        var isNba = sport == "nba";
        var basePace = isNba ? 99.5 : 70.5;
        var pace = R1(basePace + (rng.NextDouble() - 0.5) * (isNba ? 8 : 6));
        var ortg = R1((isNba ? 113.5 : 112.0) + (strength - 78) * 0.48 + (rng.NextDouble() - 0.5) * 3);
        var drtg = R1((isNba ? 113.5 : 112.0) - (strength - 78) * 0.44 + (rng.NextDouble() - 0.5) * 3);
        var ppg = (ortg / 100.0) * pace;
        var oppPpg = (drtg / 100.0) * pace;

        var last5 = new List<RecentGameDto>(5);
        var form = new List<string>(5);
        double ptsSum = 0, oppSum = 0, rebSum = 0, astSum = 0, tovSum = 0, fSum = 0, ftaSum = 0, fgSum = 0, tpSum = 0;

        for (var i = 0; i < 5; i++)
        {
            var isHome = i % 2 == 0;
            var opp = opps.Count > 0 ? opps[(int)((DeterministicRng.Hash(name) + (uint)(i * 2)) % (uint)opps.Count)] : "Rival BC";
            var sc = (int)Math.Round(ppg + (isHome ? 2.5 : -2) + (rng.NextDouble() - 0.48) * (isNba ? 16 : 12));
            var al = (int)Math.Round(oppPpg + (isHome ? -2 : 2) + (rng.NextDouble() - 0.5) * (isNba ? 16 : 12));
            if (sc == al) sc += 2;
            var res = sc > al ? "W" : "L";
            var reb = (int)Math.Round((isNba ? 43 : 34) + (rng.NextDouble() - 0.5) * 9);
            var ast = (int)Math.Round((isNba ? 26 : 18) + (rng.NextDouble() - 0.5) * 7);
            var tov = (int)Math.Round((isNba ? 13 : 12) + (rng.NextDouble() - 0.5) * 5);
            var fouls = (int)Math.Round((isNba ? 19.5 : 20.5) + (rng.NextDouble() - 0.5) * 5);
            var fta = (int)Math.Round((isNba ? 22 : 19) + (rng.NextDouble() - 0.5) * 8);
            var fgPct = R1((isNba ? 47.2 : 46.5) + (rng.NextDouble() - 0.5) * 7);
            var tpPct = R1((isNba ? 36.8 : 37.2) + (rng.NextDouble() - 0.5) * 9);

            form.Add(res);
            ptsSum += sc; oppSum += al; rebSum += reb; astSum += ast;
            tovSum += tov; fSum += fouls; ftaSum += fta; fgSum += fgPct; tpSum += tpPct;

            last5.Add(new RecentGameDto(
                Date: MinusDays(dateStr, 2 + i * (isNba ? 2 : 4)),
                Opponent: string.Equals(opp, name, StringComparison.OrdinalIgnoreCase) ? "City Hoops" : opp,
                Venue: isHome ? "H" : "A",
                Gf: sc, Ga: al, Score: $"{sc}-{al}", Result: res,
                Fouls: fouls, Reb: reb, Ast: ast, Tov: tov, Fta: fta, FgPct: fgPct, TpPct: tpPct
            ));
        }

        return new TeamStatsDto(
            Name: name, ShortName: Abbr(name), Color: GetColor(name), Strength: strength, Form: form,
            FoulsAvg: R1(fSum / 5.0),
            Ppg: R1(ptsSum / 5.0), OppPpg: R1(oppSum / 5.0), Ortg: ortg, Drtg: drtg, NetRtg: R1(ortg - drtg), Pace: pace,
            RebAvg: R1(rebSum / 5.0), AstAvg: R1(astSum / 5.0), TovAvg: R1(tovSum / 5.0),
            FtaAvg: R1(ftaSum / 5.0), FgPctAvg: R1(fgSum / 5.0), ThreePctAvg: R1(tpSum / 5.0),
            RestDays: rng.NextInt(3) + 1, IsB2B: rng.NextDouble() < 0.22,
            OverRatePct: (int)Math.Round(40 + rng.NextDouble() * 40),
            Last5: last5
        );
    }

    public static RefereeDto BuildBasketballRef(
        string name, string country, string sport, string dateStr, DeterministicRng rng,
        double? foulsOverride = null, double? ftsOverride = null, double? techsOverride = null, double? deltaOverride = null,
        List<string>? crew = null, bool isEstimated = false, bool statsEstimated = false)
    {
        var isNba = sport == "nba";
        var avgFouls = isNba ? 39.5 : 41.2;
        if (isEstimated || statsEstimated)
        {
            return new RefereeDto(
                Name: name, Country: country, Role: "Crew Chief",
                GamesOfficiated: 0,
                FoulsPerGame: foulsOverride ?? avgFouls,
                HomeWinPct: 56, Strictness: 50,
                IsEstimated: isEstimated, StatsEstimated: true, RecentGames: [],
                Crew: crew ?? [],
                FtPerGame: ftsOverride ?? (isNba ? 44.5 : 38.0),
                TechPerGame: techsOverride ?? 0.6,
                TotalPointsImpact: deltaOverride ?? 0.0,
                OverPct: 50,
                LeagueAvgFouls: avgFouls
            );
        }

        var fouls = foulsOverride ?? R1(avgFouls + (rng.NextDouble() - 0.45) * 6.5);
        var fts = ftsOverride ?? R1((isNba ? 44.5 : 38.0) + (fouls - 40) * 1.15);
        var techs = techsOverride ?? R2(0.45 + rng.NextDouble() * 0.75);
        var delta = deltaOverride ?? R1((fouls - avgFouls) * 0.95);
        var strict = Math.Clamp((int)Math.Round(((fouls - 33) / 14.0) * 70 + techs * 20), 25, 95);

        var rec = new List<RefRecentGameDto>(5);
        for (var i = 0; i < 5; i++)
        {
            var hs = (int)Math.Round((isNba ? 114 : 82) + (rng.NextDouble() - 0.45) * 20);
            var ascore = (int)Math.Round((isNba ? 111 : 79) + (rng.NextDouble() - 0.5) * 20);
            rec.Add(new RefRecentGameDto(
                Date: MinusDays(dateStr, 2 + i * 4),
                Fixture: isNba ? $"NBA Slate #{i + 1}" : $"EuroLeague R{18 - i}",
                Score: $"{hs}-{ascore}",
                Fouls: (int)Math.Round(fouls + (rng.NextDouble() - 0.5) * 8),
                Fts: (int)Math.Round(fts + (rng.NextDouble() - 0.5) * 10),
                Techs: rng.NextDouble() < techs ? 1 : 0,
                TotalPts: hs + ascore
            ));
        }

        return new RefereeDto(
            Name: name, Country: country, Role: "Crew Chief",
            GamesOfficiated: (int)Math.Round(18 + rng.NextDouble() * 24),
            FoulsPerGame: fouls,
            HomeWinPct: (int)Math.Round(51 + rng.NextDouble() * 14),
            Strictness: strict,
            IsEstimated: isEstimated, StatsEstimated: statsEstimated, RecentGames: rec,
            Crew: crew ?? ["Official 2", "Official 3"],
            FtPerGame: fts, TechPerGame: techs, TotalPointsImpact: delta,
            OverPct: (int)Math.Round(45 + delta * 3.1 + rng.NextDouble() * 8),
            LeagueAvgFouls: avgFouls
        );
    }

    public static List<H2hDto> BuildH2h(string home, string away, string sport, DeterministicRng rng)
    {
        var list = new List<H2hDto>(4);
        for (var i = 0; i < 4; i++)
        {
            var hg = sport == "football" ? (int)(rng.NextDouble() * 3.6) : (int)Math.Round((sport == "nba" ? 113 : 81) + (rng.NextDouble() - 0.45) * 18);
            var ag = sport == "football" ? (int)(rng.NextDouble() * 2.8) : (int)Math.Round((sport == "nba" ? 110 : 78) + (rng.NextDouble() - 0.5) * 18);
            list.Add(new H2hDto(
                Date: $"{2026 - i / 2}-{1 + (i * 3) % 11:D2}-{10 + i * 4:D2}",
                Venue: i % 2 == 0 ? home : away,
                HomeScore: hg,
                AwayScore: ag,
                CardsOrFouls: sport == "football" ? (int)Math.Round(3 + rng.NextDouble() * 5) : (int)Math.Round(36 + rng.NextDouble() * 12)
            ));
        }
        return list;
    }

    private sealed record FbSeed(string League, string Country, string Tier, string Slug, string Time, string Status, string Home, int Hs, string Away, int As, double AvgY, string RefName, string RefCountry, double Yc, double Rc, double Fouls, double Pens, string? Minute = null, int? HSc = null, int? ASc = null);
    private sealed record BkSeed(string Time, string Home, int Hs, string Away, int As, string RefName, string RefCountry, double Fouls, double Fts, double Techs, double Delta, string[] Crew);

    public static List<MatchDto> GenerateDemoMatches(string dateStr)
    {
        FbSeed[] fbSeeds =
        [
            new("Super League Greece", "Greece", "Div 1", "gre.1", "19:30", "upcoming", "Olympiacos", 82, "PAOK", 79, 5.1, "Tassos Sidiropoulos", "Greece", 5.8, 0.34, 27.6, 0.42),
            new("Super League Greece", "Greece", "Div 1", "gre.1", "17:00", "live", "Panathinaikos", 80, "AEK Athens", 80, 5.1, "Daniel Siebert", "Germany", 5.4, 0.28, 26.2, 0.36, "64'", 1, 0),
            new("Super League Greece", "Greece", "Div 1", "gre.1", "15:00", "finished", "Aris Thessaloniki", 73, "Asteras Tripolis", 68, 5.1, "Anastasios Papapetrou", "Greece", 4.9, 0.22, 25.4, 0.29, null, 2, 1),
            new("Super League 2", "Greece", "Div 2", "gre.2", "14:45", "finished", "AEL Larissa", 62, "Iraklis Thessaloniki", 60, 5.6, "K. Tsiaras", "Greece", 6.1, 0.38, 28.9, 0.35, null, 1, 1),
            new("UEFA Champions League", "Europe", "UCL", "uefa.champions", "22:00", "upcoming", "Real Madrid", 93, "Bayern Munich", 90, 4.2, "Szymon Marciniak", "Poland", 4.3, 0.19, 23.1, 0.33),
            new("UEFA Champions League", "Europe", "UCL", "uefa.champions", "22:00", "upcoming", "Inter Milan", 89, "Arsenal", 88, 4.2, "Clément Turpin", "France", 3.6, 0.14, 21.4, 0.28),
            new("UEFA Europa League", "Europe", "UEL", "uefa.europa", "20:00", "upcoming", "Roma", 82, "Athletic Club", 80, 4.6, "Jesús Gil Manzano", "Spain", 5.7, 0.36, 26.8, 0.44),
            new("Premier League", "England", "Div 1", "eng.1", "21:30", "upcoming", "Liverpool", 91, "Chelsea", 83, 4.1, "Anthony Taylor", "England", 4.8, 0.24, 22.8, 0.37),
            new("Premier League", "England", "Div 1", "eng.1", "19:30", "upcoming", "Manchester City", 92, "Tottenham Hotspur", 81, 4.1, "Michael Oliver", "England", 3.9, 0.17, 21.2, 0.29),
            new("EFL Championship", "England", "Div 2", "eng.2", "21:45", "upcoming", "Leeds United", 75, "Sunderland", 72, 4.3, "Andy Madley", "England", 4.2, 0.15, 22.5, 0.25),
            new("EFL League One", "England", "Div 3", "eng.3", "21:45", "upcoming", "Birmingham City", 69, "Wrexham", 66, 4.4, "Sam Barrott", "England", 4.6, 0.18, 23.7, 0.27),
            new("EFL League Two", "England", "Div 4", "eng.4", "21:45", "upcoming", "Notts County", 60, "Bradford City", 61, 4.5, "Darren Drysdale", "England", 5.1, 0.29, 24.8, 0.31),
            new("La Liga", "Spain", "Div 1", "esp.1", "22:00", "upcoming", "Barcelona", 91, "Atlético Madrid", 85, 4.9, "Ricardo de Burgos", "Spain", 5.2, 0.26, 25.3, 0.34),
            new("La Liga", "Spain", "Div 1", "esp.1", "19:30", "live", "Sevilla", 76, "Real Sociedad", 79, 4.9, "Alejandro Hernández", "Spain", 5.9, 0.35, 27.4, 0.45, "38'", 1, 1),
            new("La Liga 2", "Spain", "Div 2", "esp.2", "21:30", "upcoming", "Levante", 68, "Racing Santander", 69, 5.2, "D. Trujillo Suárez", "Spain", 5.5, 0.31, 26.6, 0.32),
            new("Serie A", "Italy", "Div 1", "ita.1", "21:45", "upcoming", "Juventus", 84, "AC Milan", 83, 4.4, "Daniele Orsato", "Italy", 4.9, 0.22, 24.9, 0.29),
            new("Serie A", "Italy", "Div 1", "ita.1", "19:00", "upcoming", "Napoli", 85, "Atalanta", 83, 4.4, "Marco Guida", "Italy", 4.4, 0.19, 23.8, 0.31),
            new("Serie B", "Italy", "Div 2", "ita.2", "21:30", "upcoming", "Sassuolo", 70, "Palermo", 67, 4.8, "M. Marinelli", "Italy", 5.1, 0.27, 26.1, 0.34),
            new("Bundesliga", "Germany", "Div 1", "ger.1", "21:30", "upcoming", "Bayer Leverkusen", 87, "Borussia Dortmund", 82, 4.0, "Felix Zwayer", "Germany", 4.7, 0.21, 24.2, 0.38),
            new("2. Bundesliga", "Germany", "Div 2", "ger.2", "19:30", "upcoming", "Hamburger SV", 71, "1. FC Köln", 70, 4.4, "T. Stieler", "Germany", 4.3, 0.17, 22.9, 0.26),
            new("Ligue 1", "France", "Div 1", "fra.1", "22:00", "upcoming", "Paris Saint-Germain", 90, "AS Monaco", 82, 3.9, "François Letexier", "France", 3.8, 0.16, 21.6, 0.29),
            new("Ligue 2", "France", "Div 2", "fra.2", "21:45", "upcoming", "FC Lorient", 67, "Paris FC", 66, 4.2, "B. Millot", "France", 4.1, 0.18, 23.0, 0.24),
            new("Primeira Liga", "Portugal", "Div 1", "por.1", "22:15", "upcoming", "Sporting CP", 85, "FC Porto", 83, 5.0, "João Pinheiro", "Portugal", 5.6, 0.33, 27.1, 0.41),
            new("Eredivisie", "Netherlands", "Div 1", "ned.1", "21:00", "upcoming", "PSV Eindhoven", 83, "Ajax", 80, 3.3, "Danny Makkelie", "Netherlands", 3.4, 0.14, 20.4, 0.27),
            new("Süper Lig", "Turkey", "Div 1", "tur.1", "19:00", "upcoming", "Galatasaray", 83, "Fenerbahçe", 82, 5.3, "Halil Umut Meler", "Turkey", 5.9, 0.37, 27.9, 0.43),
            new("Belgian Pro League", "Belgium", "Div 1", "bel.1", "21:30", "upcoming", "Club Brugge", 77, "Anderlecht", 75, 4.2, "Lawrence Visser", "Belgium", 4.4, 0.20, 23.5, 0.28),
            new("Scottish Premiership", "Scotland", "Div 1", "sco.1", "21:45", "upcoming", "Celtic", 80, "Rangers", 76, 4.1, "John Beaton", "Scotland", 4.8, 0.25, 24.4, 0.36),
            new("Ekstraklasa", "Poland", "Div 1", "pol.1", "18:30", "upcoming", "Legia Warsaw", 71, "Lech Poznań", 72, 4.6, "P. Raczkowski", "Poland", 4.8, 0.21, 24.1, 0.30),
            new("Brasileirão Série A", "Brazil", "Div 1", "bra.1", "23:30", "upcoming", "Flamengo", 82, "Palmeiras", 81, 5.4, "Wilton Sampaio", "Brazil", 6.2, 0.39, 28.4, 0.42),
            new("Liga Profesional", "Argentina", "Div 1", "arg.1", "23:00", "upcoming", "River Plate", 80, "Boca Juniors", 78, 5.8, "Facundo Tello", "Argentina", 6.4, 0.44, 29.1, 0.38),
            new("Liga MX", "Mexico", "Div 1", "mex.1", "23:45", "upcoming", "Club América", 77, "Cruz Azul", 75, 4.8, "César Ramos", "Mexico", 5.1, 0.27, 25.0, 0.33),
            new("MLS", "USA", "Div 1", "usa.1", "23:30", "upcoming", "Inter Miami", 78, "LAFC", 76, 4.1, "Ismail Elfath", "USA", 4.0, 0.16, 22.1, 0.32),
            new("J1 League", "Japan", "Div 1", "jpn.1", "12:00", "finished", "Vissel Kobe", 74, "Yokohama F. Marinos", 72, 2.9, "Yusuke Araki", "Japan", 2.7, 0.08, 19.6, 0.21, null, 2, 0),
            new("A-League Men", "Australia", "Div 1", "aus.1", "10:45", "finished", "Melbourne Victory", 69, "Sydney FC", 70, 4.0, "Alireza Faghani", "Australia", 3.9, 0.15, 21.8, 0.29, null, 3, 2),
            new("Saudi Pro League", "Saudi Arabia", "Div 1", "ksa.1", "18:00", "upcoming", "Al Hilal", 83, "Al Nassr", 80, 4.3, "Slavko Vinčić", "Slovenia", 4.5, 0.18, 23.4, 0.31),
            new("South African Premiership", "South Africa", "Div 1", "rsa.1", "17:30", "upcoming", "Mamelodi Sundowns", 73, "Orlando Pirates", 69, 4.2, "Abongile Tom", "South Africa", 4.3, 0.19, 23.2, 0.28)
        ];

        BkSeed[] nbaSeeds =
        [
            new("02:30", "Boston Celtics", 89, "New York Knicks", 83, "Scott Foster", "USA", 43.4, 49.8, 0.95, 4.1, ["Tony Brothers", "Gediminas Petraitis"]),
            new("03:00", "Denver Nuggets", 86, "Oklahoma City Thunder", 88, "Zach Zarba", "USA", 41.2, 46.5, 0.62, 1.8, ["Josh Tiven", "Kevin Scott"]),
            new("03:30", "Milwaukee Bucks", 82, "Cleveland Cavaliers", 87, "Marc Davis", "USA", 38.6, 42.1, 0.55, -1.4, ["Sean Wright", "Nick Buchert"]),
            new("05:00", "Los Angeles Lakers", 81, "Golden State Warriors", 82, "Ed Malloy", "USA", 42.8, 48.9, 0.88, 3.6, ["James Williams", "Courtney Kirkland"]),
            new("05:30", "Phoenix Suns", 79, "Dallas Mavericks", 84, "John Goble", "USA", 37.9, 41.0, 0.48, -2.1, ["David Guthrie", "Tre Maddox"])
        ];

        BkSeed[] euroSeeds =
        [
            new("21:15", "Panathinaikos AKTOR", 88, "Real Madrid", 86, "Damir Javor", "Slovenia", 44.2, 43.1, 0.92, 3.5, ["Piotr Pastusiak", "Saulius Racys"]),
            new("21:00", "Olympiacos Piraeus", 88, "Fenerbahçe Beko", 84, "Sreten Radović", "Croatia", 43.1, 41.4, 0.78, 2.2, ["Miguel Ángel Pérez", "Joseph Bissang"]),
            new("20:30", "Anadolu Efes", 81, "FC Barcelona", 84, "Ilija Belošević", "Serbia", 41.6, 38.8, 0.65, 0.4, ["Olegs Latisevs", "Carlos Peruga"]),
            new("21:30", "AS Monaco", 85, "Partizan Belgrade", 80, "Robert Lottermoser", "Germany", 38.9, 35.4, 0.44, -2.6, ["Emilio Pérez Pizarro", "Gytis Vilius"]),
            new("21:45", "EA7 Emporio Armani Milan", 79, "Maccabi Tel Aviv", 78, "Mehdi Difallah", "France", 42.4, 40.5, 0.81, 1.9, ["Milan Nedović", "Jordi Aliaga"])
        ];

        var fbOpps = fbSeeds.SelectMany(s => new[] { s.Home, s.Away }).ToList();
        var nbaOpps = nbaSeeds.SelectMany(s => new[] { s.Home, s.Away }).ToList();
        var elOpps = euroSeeds.SelectMany(s => new[] { s.Home, s.Away }).ToList();
        var result = new List<MatchDto>(fbSeeds.Length + nbaSeeds.Length + euroSeeds.Length);

        for (var i = 0; i < fbSeeds.Length; i++)
        {
            var f = fbSeeds[i];
            var rng = new DeterministicRng($"{dateStr}-fb-{f.Home}-{f.Away}");
            result.Add(new MatchDto(
                Id: $"demo-fb-{i}-{dateStr}",
                Sport: "football",
                League: f.League,
                LeagueSlug: f.Slug,
                Country: f.Country,
                Flag: GetFlag(f.Country),
                Tier: f.Tier,
                Date: dateStr,
                Time: f.Time,
                Status: f.Status,
                Minute: f.Minute,
                Score: f.HSc.HasValue && f.ASc.HasValue ? new ScoreDto(f.HSc.Value, f.ASc.Value) : null,
                Venue: $"{f.Home} Stadium",
                Home: BuildFootballTeam(f.Home, f.Hs, fbOpps, dateStr, rng),
                Away: BuildFootballTeam(f.Away, f.As, fbOpps, dateStr, rng),
                Referee: BuildFootballRef(f.RefName, f.RefCountry, f.AvgY, dateStr, rng, f.Yc, f.Rc, f.Fouls, f.Pens),
                H2h: BuildH2h(f.Home, f.Away, "football", rng),
                Origin: new OriginDto("DEMO", "Built-in Global Demo Dataset", "Synthetic Last-5 Team Model", "Curated Historical Referee Profile (Demo)")
            ));
        }

        for (var i = 0; i < nbaSeeds.Length; i++)
        {
            var f = nbaSeeds[i];
            var rng = new DeterministicRng($"{dateStr}-nba-{f.Home}-{f.Away}");
            result.Add(new MatchDto(
                Id: $"demo-nba-{i}-{dateStr}", Sport: "nba", League: "NBA", LeagueSlug: "nba",
                Country: "USA", Flag: "🇺🇸", Tier: "NBA", Date: dateStr, Time: f.Time, Status: "upcoming",
                Minute: null, Score: null, Venue: $"{f.Home} Arena",
                Home: BuildBasketballTeam(f.Home, f.Hs, "nba", nbaOpps, dateStr, rng),
                Away: BuildBasketballTeam(f.Away, f.As, "nba", nbaOpps, dateStr, rng),
                Referee: BuildBasketballRef(f.RefName, f.RefCountry, "nba", dateStr, rng, f.Fouls, f.Fts, f.Techs, f.Delta, [.. f.Crew]),
                H2h: BuildH2h(f.Home, f.Away, "nba", rng),
                Origin: new OriginDto("DEMO", "Built-in NBA Demo Slate", "Synthetic Last-5 Pace/ORtg/DRtg Model", "Curated NBA Crew Chief Profile (Demo)")
            ));
        }

        for (var i = 0; i < euroSeeds.Length; i++)
        {
            var f = euroSeeds[i];
            var rng = new DeterministicRng($"{dateStr}-euro-{f.Home}-{f.Away}");
            result.Add(new MatchDto(
                Id: $"demo-euro-{i}-{dateStr}", Sport: "euroleague", League: "EuroLeague", LeagueSlug: "euroleague",
                Country: "Europe", Flag: "🇪🇺", Tier: "EL", Date: dateStr, Time: f.Time, Status: "upcoming",
                Minute: null, Score: null, Venue: $"{f.Home} Arena",
                Home: BuildBasketballTeam(f.Home, f.Hs, "euroleague", elOpps, dateStr, rng),
                Away: BuildBasketballTeam(f.Away, f.As, "euroleague", elOpps, dateStr, rng),
                Referee: BuildBasketballRef(f.RefName, f.RefCountry, "euroleague", dateStr, rng, f.Fouls, f.Fts, f.Techs, f.Delta, [.. f.Crew]),
                H2h: BuildH2h(f.Home, f.Away, "euroleague", rng),
                Origin: new OriginDto("DEMO", "Built-in EuroLeague Demo Slate", "Synthetic Last-5 Efficiency Model", "Curated EuroLeague Referee Profile (Demo)")
            ));
        }

        return result;
    }
}
