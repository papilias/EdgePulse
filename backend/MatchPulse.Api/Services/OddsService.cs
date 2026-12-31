using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using MatchPulse.Api.Models;
using Microsoft.Extensions.Caching.Memory;

namespace MatchPulse.Api.Services;

public sealed partial class OddsService(
    IHttpClientFactory httpFactory,
    SafeHttpGuard guard,
    IMemoryCache cache,
    IConfiguration config,
    ILogger<OddsService> logger)
{
    private const string CacheKey = "odds:upcoming:eu:h2h_totals";

    [LoggerMessage(Level = LogLevel.Warning, Message = "Blocked unsafe Odds API URL: {Reason}")]
    private partial void LogBlockedUrl(string? reason);

    [LoggerMessage(Level = LogLevel.Information, Message = "Odds API unavailable: {Msg}")]
    private partial void LogOddsUnavailable(string msg);

    [GeneratedRegex(@"\b(fc|cf|ac|as|sc|cd|ud|fk|sk|bc|afc|united|city|town|club|athletic|real|sporting|w|women)\b", RegexOptions.IgnoreCase)]
    private static partial Regex NoiseWordsRegex();

    [GeneratedRegex(@"[^a-z0-9 ]")]
    private static partial Regex NonAlnumRegex();

    public sealed record OddsEvent(
        string SportKey,
        string HomeNorm,
        string AwayNorm,
        double? BestHome,
        string? BestHomeBook,
        double? BestDraw,
        double? BestAway,
        string? BestAwayBook,
        double? TotalLine,
        double? BestOver,
        double? BestUnder,
        int BookCount,
        string UpdatedAt,
        List<BookmakerOddDto> Books
    );

    public async Task<(List<OddsEvent> Events, ProviderDiagnosticDto? Diagnostic)> GetUpcomingOddsAsync(CancellationToken ct)
    {
        var apiKey = config["MatchPulse:OddsApiKey"];
        if (string.IsNullOrWhiteSpace(apiKey))
            return ([], null);

        if (cache.TryGetValue(CacheKey, out List<OddsEvent>? cached) && cached is not null)
            return (cached, new ProviderDiagnosticDto("The Odds API (cached)", cached.Count > 0 ? "ok" : "warn", cached.Count, 0, $"{cached.Count} events (cached)"));

        var sw = Stopwatch.StartNew();
        var url = $"https://api.the-odds-api.com/v4/sports/upcoming/odds/?apiKey={Uri.EscapeDataString(apiKey)}&regions=eu&markets=h2h,totals&oddsFormat=decimal";
        var (ok, uri, err) = await guard.ValidateAsync(url, ct);
        if (!ok || uri is null)
        {
            LogBlockedUrl(err);
            return ([], new ProviderDiagnosticDto("The Odds API", "err", 0, 0, "Blocked by SSRF guard"));
        }

        try
        {
            var client = httpFactory.CreateClient("sports");
            using var res = await client.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, ct);
            sw.Stop();
            if (!res.IsSuccessStatusCode)
            {
                return ([], new ProviderDiagnosticDto("The Odds API", "warn", 0, (int)sw.ElapsedMilliseconds, $"HTTP {(int)res.StatusCode}"));
            }

            await using var stream = await res.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, new JsonDocumentOptions { MaxDepth = 20 }, ct);
            if (doc.RootElement.ValueKind != JsonValueKind.Array)
                return ([], new ProviderDiagnosticDto("The Odds API", "warn", 0, (int)sw.ElapsedMilliseconds, "Invalid payload"));

            var events = new List<OddsEvent>();
            var nowIso = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);

            foreach (var ev in doc.RootElement.EnumerateArray())
            {
                var sportKey = ev.TryGetProperty("sport_key", out var sk) ? sk.GetString() ?? "" : "";
                var homeRaw = ev.TryGetProperty("home_team", out var ht) ? ht.GetString() ?? "" : "";
                var awayRaw = ev.TryGetProperty("away_team", out var at) ? at.GetString() ?? "" : "";
                if (string.IsNullOrEmpty(homeRaw) || string.IsNullOrEmpty(awayRaw)) continue;

                double? bestHome = null, bestDraw = null, bestAway = null;
                string? bestHomeBook = null, bestAwayBook = null;
                double? totalLine = null, bestOver = null, bestUnder = null;
                var bookCount = 0;
                var books = new List<BookmakerOddDto>();

                if (ev.TryGetProperty("bookmakers", out var bms) && bms.ValueKind == JsonValueKind.Array)
                {
                    bookCount = bms.GetArrayLength();
                    foreach (var bm in bms.EnumerateArray())
                    {
                        var bmTitle = bm.TryGetProperty("title", out var bt) ? bt.GetString() : null;
                        double? bHome = null, bDraw = null, bAway = null, bLine = null, bOver = null, bUnder = null;
                        if (!bm.TryGetProperty("markets", out var mkts) || mkts.ValueKind != JsonValueKind.Array) continue;

                        foreach (var mkt in mkts.EnumerateArray())
                        {
                            var mKey = mkt.TryGetProperty("key", out var mk) ? mk.GetString() : null;
                            if (!mkt.TryGetProperty("outcomes", out var outs) || outs.ValueKind != JsonValueKind.Array) continue;

                            if (mKey == "h2h")
                            {
                                foreach (var o in outs.EnumerateArray())
                                {
                                    var oName = o.TryGetProperty("name", out var on) ? on.GetString() ?? "" : "";
                                    if (!o.TryGetProperty("price", out var pr) || pr.ValueKind != JsonValueKind.Number) continue;
                                    var price = pr.GetDouble();
                                    if (string.Equals(oName, homeRaw, StringComparison.OrdinalIgnoreCase))
                                    {
                                        bHome = Math.Round(price, 2);
                                        if (!bestHome.HasValue || price > bestHome.Value) { bestHome = price; bestHomeBook = bmTitle; }
                                    }
                                    else if (string.Equals(oName, awayRaw, StringComparison.OrdinalIgnoreCase))
                                    {
                                        bAway = Math.Round(price, 2);
                                        if (!bestAway.HasValue || price > bestAway.Value) { bestAway = price; bestAwayBook = bmTitle; }
                                    }
                                    else if (string.Equals(oName, "Draw", StringComparison.OrdinalIgnoreCase))
                                    {
                                        bDraw = Math.Round(price, 2);
                                        if (!bestDraw.HasValue || price > bestDraw.Value) bestDraw = price;
                                    }
                                }
                            }
                            else if (mKey == "totals")
                            {
                                foreach (var o in outs.EnumerateArray())
                                {
                                    var oName = o.TryGetProperty("name", out var on) ? on.GetString() ?? "" : "";
                                    if (!o.TryGetProperty("price", out var pr) || pr.ValueKind != JsonValueKind.Number) continue;
                                    var price = pr.GetDouble();
                                    var pt = o.TryGetProperty("point", out var ptEl) && ptEl.ValueKind == JsonValueKind.Number ? ptEl.GetDouble() : (double?)null;
                                    if (!totalLine.HasValue && pt.HasValue) totalLine = pt;
                                    if (!bLine.HasValue && pt.HasValue) bLine = pt;
                                    if (pt.HasValue && totalLine.HasValue && Math.Abs(pt.Value - totalLine.Value) < 0.01)
                                    {
                                        if (string.Equals(oName, "Over", StringComparison.OrdinalIgnoreCase))
                                        {
                                            bOver = Math.Round(price, 2);
                                            if (!bestOver.HasValue || price > bestOver.Value) bestOver = price;
                                        }
                                        else if (string.Equals(oName, "Under", StringComparison.OrdinalIgnoreCase))
                                        {
                                            bUnder = Math.Round(price, 2);
                                            if (!bestUnder.HasValue || price > bestUnder.Value) bestUnder = price;
                                        }
                                    }
                                }
                            }
                        }

                        if (!string.IsNullOrEmpty(bmTitle) && books.Count < 8 && (bHome.HasValue || bAway.HasValue || bOver.HasValue))
                            books.Add(new BookmakerOddDto(bmTitle, bHome, bDraw, bAway, bLine, bOver, bUnder));
                    }
                }

                events.Add(new OddsEvent(
                    sportKey, Normalize(homeRaw), Normalize(awayRaw),
                    bestHome, bestHomeBook, bestDraw, bestAway, bestAwayBook,
                    totalLine, bestOver, bestUnder, bookCount, nowIso, books
                ));
            }

            // Cache for 60 minutes to protect the 500 req/month free quota
            var cacheMinutes = Math.Clamp(config.GetValue("MatchPulse:OddsCacheMinutes", 60), 15, 360);
            cache.Set(CacheKey, events, TimeSpan.FromMinutes(cacheMinutes));

            return (events, new ProviderDiagnosticDto("The Odds API", events.Count > 0 ? "ok" : "warn", events.Count, (int)sw.ElapsedMilliseconds, $"{events.Count} odds events ({cacheMinutes}m cache)"));
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            sw.Stop();
            LogOddsUnavailable(ex.Message);
            return ([], new ProviderDiagnosticDto("The Odds API", "err", 0, (int)sw.ElapsedMilliseconds, "Upstream unavailable"));
        }
    }

    public static MarketOddsDto? MatchOdds(MatchDto m, PredictionDto p, IReadOnlyList<OddsEvent> events)
    {
        if (events.Count == 0) return null;
        var hNorm = Normalize(m.Home.Name);
        var aNorm = Normalize(m.Away.Name);
        if (hNorm.Length < 3 || aNorm.Length < 3) return null;

        var hit = events.FirstOrDefault(e => NamesMatch(e.HomeNorm, hNorm) && NamesMatch(e.AwayNorm, aNorm));
        if (hit is null) return null;

        double? bestVal = null;
        string? bestSide = null;

        void CheckSide(string side, double modelProb, double? marketOdd)
        {
            if (!marketOdd.HasValue || marketOdd.Value <= 1.01 || modelProb <= 0.01) return;
            var evPct = Math.Round((modelProb * marketOdd.Value - 1.0) * 100.0, 1);
            if (!bestVal.HasValue || evPct > bestVal.Value)
            {
                bestVal = evPct;
                bestSide = side;
            }
        }

        CheckSide("1", p.HomeProb, hit.BestHome);
        if (m.Sport == "football") CheckSide("X", p.DrawProb, hit.BestDraw);
        CheckSide("2", p.AwayProb, hit.BestAway);

        // Also evaluate Over/Under +EV when the market line aligns with our model
        if (hit.TotalLine.HasValue)
        {
            if (m.Sport == "football" && Math.Abs(hit.TotalLine.Value - 2.5) < 0.01)
            {
                CheckSide("O 2.5", p.Over25, hit.BestOver);
                CheckSide("U 2.5", 1.0 - p.Over25, hit.BestUnder);
            }
            else if (m.Sport != "football" && Math.Abs(hit.TotalLine.Value - p.MarketLine) <= 2.5)
            {
                CheckSide($"O {hit.TotalLine.Value}", p.OverTotalProb, hit.BestOver);
                CheckSide($"U {hit.TotalLine.Value}", p.UnderTotalProb, hit.BestUnder);
            }
        }

        string? sharpBook = null;
        double? sharpFairH = null, sharpFairD = null, sharpFairA = null;
        double? sharpEdgePct = null;
        string? sharpEdgeSide = null;

        // No-Vig Fair Odds from Pinnacle / sharpest available bookmaker (RebelBetting / OddAlerts method)
        string[] sharpOrder = ["Pinnacle", "Betfair", "Matchbook", "SBOBET", "1xBet"];
        BookmakerOddDto? sharpBm = null;
        foreach (var name in sharpOrder)
        {
            sharpBm = hit.Books.FirstOrDefault(b =>
                b.Bookmaker.Contains(name, StringComparison.OrdinalIgnoreCase) &&
                b.Home is > 1.01 && b.Away is > 1.01 && (m.Sport != "football" || b.Draw is > 1.01));
            if (sharpBm is not null) break;
        }
        if (sharpBm is not null)
        {
            var invH = 1.0 / sharpBm.Home!.Value;
            var invD = m.Sport == "football" && sharpBm.Draw is > 1.01 ? 1.0 / sharpBm.Draw.Value : 0;
            var invA = 1.0 / sharpBm.Away!.Value;
            var overround = invH + invD + invA;
            if (overround > 0.9)
            {
                var pH = invH / overround;
                var pD = invD / overround;
                var pA = invA / overround;
                sharpBook = sharpBm.Bookmaker;
                sharpFairH = Math.Round(1.0 / pH, 2);
                sharpFairD = m.Sport == "football" && pD > 0 ? Math.Round(1.0 / pD, 2) : null;
                sharpFairA = Math.Round(1.0 / pA, 2);

                void CheckSharp(string side, double fairProb, double? bestSoft)
                {
                    if (!bestSoft.HasValue || bestSoft.Value <= 1.01) return;
                    var edge = Math.Round((fairProb * bestSoft.Value - 1.0) * 100.0, 2);
                    if (!sharpEdgePct.HasValue || edge > sharpEdgePct.Value)
                    {
                        sharpEdgePct = edge;
                        sharpEdgeSide = side;
                    }
                }
                CheckSharp("1", pH, hit.BestHome);
                if (m.Sport == "football") CheckSharp("X", pD, hit.BestDraw);
                CheckSharp("2", pA, hit.BestAway);
            }
        }

        return new MarketOddsDto(
            HomeOdd: hit.BestHome.HasValue ? Math.Round(hit.BestHome.Value, 2) : null,
            DrawOdd: hit.BestDraw.HasValue ? Math.Round(hit.BestDraw.Value, 2) : null,
            AwayOdd: hit.BestAway.HasValue ? Math.Round(hit.BestAway.Value, 2) : null,
            BestHomeBook: hit.BestHomeBook,
            BestAwayBook: hit.BestAwayBook,
            TotalLine: hit.TotalLine,
            OverOdd: hit.BestOver.HasValue ? Math.Round(hit.BestOver.Value, 2) : null,
            UnderOdd: hit.BestUnder.HasValue ? Math.Round(hit.BestUnder.Value, 2) : null,
            BookmakerCount: hit.BookCount,
            BestValuePct: bestVal,
            BestValueSide: bestSide,
            UpdatedAt: hit.UpdatedAt,
            Books: hit.Books,
            SharpBook: sharpBook,
            SharpFairHome: sharpFairH,
            SharpFairDraw: sharpFairD,
            SharpFairAway: sharpFairA,
            SharpEdgePct: sharpEdgePct,
            SharpEdgeSide: sharpEdgeSide
        );
    }

    private static bool NamesMatch(string a, string b)
    {
        if (a.Length < 3 || b.Length < 3) return false;
        return a == b || a.Contains(b, StringComparison.Ordinal) || b.Contains(a, StringComparison.Ordinal);
    }

    private static string Normalize(string input)
    {
        var formD = input.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(formD.Length);
        foreach (var ch in formD)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) != UnicodeCategory.NonSpacingMark)
                sb.Append(ch);
        }
        var lower = sb.ToString().Normalize(NormalizationForm.FormC).ToLowerInvariant();
        lower = NonAlnumRegex().Replace(lower, " ");
        lower = NoiseWordsRegex().Replace(lower, " ");
        return string.Join(' ', lower.Split(' ', StringSplitOptions.RemoveEmptyEntries));
    }
}
