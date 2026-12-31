using System.Globalization;
using System.Text.Json;
using MatchPulse.Api.Data;
using MatchPulse.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace MatchPulse.Api.Services;

public sealed partial class MatchAggregatorService(
    LiveSportsService liveSports,
    OddsService oddsService,
    PredictionEngine predictor,
    IMemoryCache cache,
    IConfiguration config,
    ILogger<MatchAggregatorService> logger,
    MatchPulseDbContext? db = null)
{
    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    [LoggerMessage(Level = LogLevel.Information, Message = "Loaded slate {CacheKey} from PostgreSQL cache (age {AgeMinutes:F1}m)")]
    private partial void LogDbCacheHit(string cacheKey, double ageMinutes);

    [LoggerMessage(Level = LogLevel.Warning, Message = "PostgreSQL cache operation failed: {Msg}")]
    private partial void LogDbCacheError(string msg);

    public async Task<SlateResponseDto> GetSlateAsync(
        string dateStr, bool forceLive, bool useFallback, string lang,
        string? apiFootballKey, string? footballDataKey, string? euroSeason, CancellationToken ct)
    {
        var hasCustomKey = !string.IsNullOrEmpty(apiFootballKey) || !string.IsNullOrEmpty(footballDataKey);
        var cacheKey = $"slate:{dateStr}:{lang}:{(useFallback ? 1 : 0)}:{(forceLive ? 1 : 0)}";
        var todayStr = DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var defaultTtl = string.Equals(dateStr, todayStr, StringComparison.Ordinal) ? 15 : 60;
        var ttl = Math.Clamp(config.GetValue("MatchPulse:CacheMinutes", defaultTtl), 1, 1440);

        if (!hasCustomKey && cache.TryGetValue(cacheKey, out SlateResponseDto? cached) && cached is not null)
            return cached;

        // Check Neon PostgreSQL persistent cache before hitting external APIs
        if (!hasCustomKey && db is not null)
        {
            try
            {
                var row = await db.DailySlates.AsNoTracking().FirstOrDefaultAsync(x => x.CacheKey == cacheKey, ct);
                if (row is not null)
                {
                    var age = DateTimeOffset.UtcNow - row.UpdatedAt;
                    if (age.TotalMinutes < ttl)
                    {
                        var fromDb = JsonSerializer.Deserialize<SlateResponseDto>(row.PayloadJson, JsonOpts);
                        if (fromDb is not null)
                        {
                            LogDbCacheHit(cacheKey, age.TotalMinutes);
                            var remaining = TimeSpan.FromMinutes(ttl) - age;
                            if (remaining > TimeSpan.Zero)
                                cache.Set(cacheKey, fromDb, remaining);
                            return fromDb;
                        }
                    }
                }
            }
            catch (Exception ex) when (ex is InvalidOperationException or JsonException or Npgsql.NpgsqlException)
            {
                LogDbCacheError(ex.Message);
            }
        }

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

        if (!hasCustomKey)
        {
            cache.Set(cacheKey, response, TimeSpan.FromMinutes(ttl));

            if (db is not null)
            {
                try
                {
                    var payloadJson = JsonSerializer.Serialize(response, JsonOpts);
                    var existing = await db.DailySlates.FirstOrDefaultAsync(x => x.CacheKey == cacheKey, ct);
                    if (existing is null)
                    {
                        db.DailySlates.Add(new DailySlateEntity
                        {
                            CacheKey = cacheKey,
                            Date = dateStr,
                            Lang = lang,
                            Mode = mode,
                            PayloadJson = payloadJson,
                            UpdatedAt = DateTimeOffset.UtcNow
                        });
                    }
                    else
                    {
                        existing.Mode = mode;
                        existing.PayloadJson = payloadJson;
                        existing.UpdatedAt = DateTimeOffset.UtcNow;
                    }

                    // Persist odds snapshots for Dropping Odds & historical backtesting
                    var now = DateTimeOffset.UtcNow;
                    foreach (var it in items)
                    {
                        if (it.MarketOdds is null) continue;
                        db.OddsSnapshots.Add(new OddsSnapshotEntity
                        {
                            MatchId = it.Match.Id,
                            Sport = it.Match.Sport,
                            HomeTeam = it.Match.Home.Name,
                            AwayTeam = it.Match.Away.Name,
                            HomeOdd = it.MarketOdds.HomeOdd,
                            DrawOdd = it.MarketOdds.DrawOdd,
                            AwayOdd = it.MarketOdds.AwayOdd,
                            TotalLine = it.MarketOdds.TotalLine,
                            OverOdd = it.MarketOdds.OverOdd,
                            UnderOdd = it.MarketOdds.UnderOdd,
                            BookmakerCount = it.MarketOdds.BookmakerCount,
                            CapturedAt = now
                        });
                    }

                    await db.SaveChangesAsync(ct);
                }
                catch (Exception ex) when (ex is DbUpdateException or InvalidOperationException or Npgsql.NpgsqlException)
                {
                    LogDbCacheError(ex.Message);
                }
            }
        }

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
