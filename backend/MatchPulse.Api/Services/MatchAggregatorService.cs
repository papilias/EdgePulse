using System.Globalization;
using MatchPulse.Api.Models;
using Microsoft.Extensions.Caching.Memory;

namespace MatchPulse.Api.Services;

public sealed class MatchAggregatorService(
    LiveSportsService liveSports,
    OddsService oddsService,
    PredictionEngine predictor,
    IMemoryCache cache,
    IConfiguration config)
{
    public async Task<SlateResponseDto> GetSlateAsync(
        string dateStr, bool forceLive, bool useFallback, string lang,
        string? apiFootballKey, string? footballDataKey, string? euroSeason, CancellationToken ct)
    {
        var hasCustomKey = !string.IsNullOrEmpty(apiFootballKey) || !string.IsNullOrEmpty(footballDataKey);
        var cacheKey = $"slate:{dateStr}:{lang}:{(useFallback ? 1 : 0)}:{(forceLive ? 1 : 0)}";

        if (!hasCustomKey && cache.TryGetValue(cacheKey, out SlateResponseDto? cached) && cached is not null)
            return cached;

        var mode = "DEMO";
        var diagnostics = new List<ProviderDiagnosticDto>();
        List<MatchDto> matches;

        if (forceLive)
        {
            var (liveMatches, diag) = await liveSports.SyncAllAsync(dateStr, apiFootballKey, footballDataKey, euroSeason, ct);
            diagnostics = diag;
            matches = liveMatches;

            if (matches.Count > 0)
            {
                var hasFb = matches.Any(m => m.Sport == "football");
                var hasNba = matches.Any(m => m.Sport == "nba");
                var hasEl = matches.Any(m => m.Sport == "euroleague");

                if (useFallback && (!hasFb || !hasNba || !hasEl))
                {
                    var demo = DataCatalog.GenerateDemoMatches(dateStr);
                    if (!hasFb) matches.AddRange(demo.Where(m => m.Sport == "football"));
                    if (!hasNba) matches.AddRange(demo.Where(m => m.Sport == "nba"));
                    if (!hasEl) matches.AddRange(demo.Where(m => m.Sport == "euroleague"));
                    mode = "HYBRID";
                }
                else
                {
                    mode = "LIVE";
                }
            }
            else if (useFallback)
            {
                matches = DataCatalog.GenerateDemoMatches(dateStr);
                mode = "DEMO";
            }
        }
        else
        {
            matches = DataCatalog.GenerateDemoMatches(dateStr);
            mode = "DEMO";
        }

        List<OddsService.OddsEvent> oddsEvents = [];
        if (forceLive)
        {
            var (oe, oddsDiag) = await oddsService.GetUpcomingOddsAsync(ct);
            oddsEvents = oe;
            if (oddsDiag is not null) diagnostics.Add(oddsDiag);
        }

        var items = matches
            .OrderBy(m => m.Sport == "football" ? 0 : m.Sport == "nba" ? 1 : 2)
            .ThenBy(m => GetLeaguePriority(m))
            .ThenBy(m => m.Time, StringComparer.Ordinal)
            .Select(m =>
            {
                var pred = predictor.Compute(m, lang: lang);
                var marketOdds = OddsService.MatchOdds(m, pred, oddsEvents);
                return new MatchWithPredictionDto(m, pred, marketOdds);
            })
            .ToList();
        var response = new SlateResponseDto(
            Date: dateStr,
            Mode: mode,
            SyncedAt: DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture),
            Diagnostics: diagnostics,
            Items: items
        );

        var todayStr = DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var defaultTtl = string.Equals(dateStr, todayStr, StringComparison.Ordinal) ? 15 : 60;
        var ttl = Math.Clamp(config.GetValue("MatchPulse:CacheMinutes", defaultTtl), 1, 1440);
        if (!hasCustomKey)
            cache.Set(cacheKey, response, TimeSpan.FromMinutes(ttl));

        return response;
    }

    private static readonly Dictionary<string, int> FootballLeaguePriority = new(StringComparer.OrdinalIgnoreCase)
    {
        ["uefa.champions"] = 1,
        ["eng.1"] = 2,
        ["esp.1"] = 3,
        ["ita.1"] = 4,
        ["ger.1"] = 5,
        ["fra.1"] = 6,
        ["gre.1"] = 7,
        ["uefa.europa"] = 8,
        ["uefa.europa.conf"] = 9,
        ["ned.1"] = 10,
        ["por.1"] = 11,
        ["tur.1"] = 12,
        ["bel.1"] = 13,
        ["sco.1"] = 14,
        ["bra.1"] = 15,
        ["arg.1"] = 16,
        ["usa.1"] = 17,
        ["ksa.1"] = 18,
        ["mex.1"] = 19,
        ["pol.1"] = 20,
        ["jpn.1"] = 21,
        ["aus.1"] = 22,
        ["rsa.1"] = 23,
    };

    private static int GetLeaguePriority(MatchDto m)
    {
        if (m.Sport != "football") return 0;
        if (FootballLeaguePriority.TryGetValue(m.LeagueSlug, out var p)) return p;
        return m.Tier switch
        {
            "UCL" => 1,
            "UEL" => 8,
            "UECL" => 9,
            "Div 1" => 50,
            "Div 2" => 100,
            "Div 3" => 150,
            "Div 4" => 200,
            _ => 120
        };
    }
}
