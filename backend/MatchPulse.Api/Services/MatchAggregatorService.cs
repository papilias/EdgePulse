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

                    // Save odds snapshots & compute Dropping Odds against opening snapshot
                    var now = DateTimeOffset.UtcNow;
                    var matchIds = items.Where(it => it.MarketOdds is not null).Select(it => it.Match.Id).ToList();
                    var openingMap = new Dictionary<string, OddsSnapshotEntity>(StringComparer.Ordinal);
                    if (matchIds.Count > 0)
                    {
                        var snaps = await db.OddsSnapshots
                            .AsNoTracking()
                            .Where(s => matchIds.Contains(s.MatchId))
                            .OrderBy(s => s.CapturedAt)
                            .ToListAsync(ct);
                        foreach (var s in snaps)
                            openingMap.TryAdd(s.MatchId, s);
                    }

                    for (var i = 0; i < items.Count; i++)
                    {
                        var it = items[i];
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

                        if (openingMap.TryGetValue(it.Match.Id, out var op))
                        {
                            double? hDrop = (op.HomeOdd is > 1.01 && it.MarketOdds.HomeOdd is > 1.01)
                                ? Math.Round(((op.HomeOdd.Value - it.MarketOdds.HomeOdd.Value) / op.HomeOdd.Value) * 100.0, 1)
                                : null;
                            double? aDrop = (op.AwayOdd is > 1.01 && it.MarketOdds.AwayOdd is > 1.01)
                                ? Math.Round(((op.AwayOdd.Value - it.MarketOdds.AwayOdd.Value) / op.AwayOdd.Value) * 100.0, 1)
                                : null;
                            items[i] = it with
                            {
                                MarketOdds = it.MarketOdds with
                                {
                                    OpeningHomeOdd = op.HomeOdd,
                                    OpeningAwayOdd = op.AwayOdd,
                                    HomeDropPct = hDrop,
                                    AwayDropPct = aDrop
                                }
                            };
                        }
                    }

                    // Recompute smart TTL based on live / soon-to-start matches (catches referee announcements!)
                    var smartTtl = ComputeSmartTtl(dateStr, todayStr, matches, config);
                    cache.Set(cacheKey, response with { Items = items }, TimeSpan.FromMinutes(smartTtl));
                    existing = await db.DailySlates.FirstOrDefaultAsync(x => x.CacheKey == cacheKey, ct);
                    if (existing is not null)
                        existing.PayloadJson = JsonSerializer.Serialize(response with { Items = items }, JsonOpts);

                    await db.SaveChangesAsync(ct);

                    // Throttled automatic DB rotation (runs at most once every 6 hours) so Neon stays compact
                    await RotateOldRowsAsync(db, cache, ct);
                }
                catch (Exception ex) when (ex is DbUpdateException or InvalidOperationException or Npgsql.NpgsqlException)
                {
                    LogDbCacheError(ex.Message);
                }
            }
        }

        return response;
    }

    private static int ComputeSmartTtl(string dateStr, string todayStr, IReadOnlyList<MatchDto> matches, IConfiguration config)
    {
        var configured = config.GetValue<int?>("MatchPulse:CacheMinutes");
        if (configured.HasValue) return Math.Clamp(configured.Value, 1, 1440);
        if (!string.Equals(dateStr, todayStr, StringComparison.Ordinal)) return 1440; // 24h for past/future days
        if (matches.Any(m => m.Status == "live")) return 5; // 5m when live games are in progress

        // Check if any match starts within 2 hours (Athens local clock) to catch referee announcements
        TimeZoneInfo tz;
        try { tz = TimeZoneInfo.FindSystemTimeZoneById("Europe/Athens"); }
        catch (TimeZoneNotFoundException)
        {
            try { tz = TimeZoneInfo.FindSystemTimeZoneById("GTB Standard Time"); }
            catch (TimeZoneNotFoundException) { tz = TimeZoneInfo.Local; }
        }
        var nowLocal = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, tz);
        foreach (var m in matches)
        {
            if (m.Status != "upcoming") continue;
            if (TimeOnly.TryParseExact(m.Time, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var t))
            {
                var start = new DateTimeOffset(nowLocal.Date.Add(t.ToTimeSpan()), nowLocal.Offset);
                var diffMin = (start - nowLocal).TotalMinutes;
                if (diffMin >= -180 && diffMin <= 30) return 5; // 5m near kickoff / closing-line CLV / stale upcoming
                if (diffMin > 30 && diffMin <= 120) return 10; // 10m before kickoff
            }
        }
        return 30;
    }

    private static async Task RotateOldRowsAsync(MatchPulseDbContext db, IMemoryCache cache, CancellationToken ct)
    {
        const string rotKey = "db:last_rotation";
        if (cache.TryGetValue(rotKey, out _)) return;
        cache.Set(rotKey, true, TimeSpan.FromHours(6));

        var slateCutoff = DateTimeOffset.UtcNow.AddDays(-30);
        var oddsCutoff = DateTimeOffset.UtcNow.AddDays(-30);
        var statsCutoff = DateTimeOffset.UtcNow.AddDays(-14);

        await db.DailySlates.Where(x => x.UpdatedAt < slateCutoff).ExecuteDeleteAsync(ct);
        await db.OddsSnapshots.Where(x => x.CapturedAt < oddsCutoff).ExecuteDeleteAsync(ct);
        await db.TeamStatsCache.Where(x => x.UpdatedAt < statsCutoff).ExecuteDeleteAsync(ct);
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
