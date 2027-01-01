using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using MatchPulse.Api.Data;
using MatchPulse.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace MatchPulse.Api.Services;

public sealed partial class LiveSportsService(
    IHttpClientFactory httpFactory,
    SafeHttpGuard guard,
    IConfiguration config,
    ILogger<LiveSportsService> logger,
    MatchPulseDbContext? db = null)
{
    private static readonly JsonSerializerOptions TeamJsonOpts = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    [LoggerMessage(Level = LogLevel.Warning, Message = "Blocked unsafe upstream URL: {Reason}")]
    private partial void LogBlockedUrl(string? reason);

    [LoggerMessage(Level = LogLevel.Information, Message = "Provider {Name} unavailable: {Msg}")]
    private partial void LogProviderUnavailable(string name, string msg);

    private async Task<JsonDocument?> FetchJsonAsync(string url, Dictionary<string, string>? headers, CancellationToken ct)
    {
        var (ok, uri, err) = await guard.ValidateAsync(url, ct);
        if (!ok || uri is null)
        {
            LogBlockedUrl(err);
            return null;
        }

        var client = httpFactory.CreateClient("sports");
        using var req = new HttpRequestMessage(HttpMethod.Get, uri);
        if (headers is not null)
        {
            foreach (var kv in headers)
                req.Headers.TryAddWithoutValidation(kv.Key, kv.Value);
        }

        using var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
        if (!res.IsSuccessStatusCode) return null;

        await using var stream = await res.Content.ReadAsStreamAsync(ct);
        try
        {
            return await JsonDocument.ParseAsync(stream, new JsonDocumentOptions { MaxDepth = 20 }, ct);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public async Task<(List<MatchDto> Matches, List<ProviderDiagnosticDto> Diagnostics)> SyncAllAsync(
        string dateStr, string? apiFootballKeyHeader, string? footballDataKeyHeader, string? euroSeasonHeader, CancellationToken ct)
    {
        var ymd = dateStr.Replace("-", "", StringComparison.Ordinal);
        var season = !string.IsNullOrWhiteSpace(euroSeasonHeader)
            ? euroSeasonHeader
            : config["MatchPulse:EuroLeagueSeason"] ?? "E2026";
        var apiFootballKey = !string.IsNullOrWhiteSpace(apiFootballKeyHeader)
            ? apiFootballKeyHeader
            : config["MatchPulse:ApiFootballKey"];
        var footballDataKey = !string.IsNullOrWhiteSpace(footballDataKeyHeader)
            ? footballDataKeyHeader
            : config["MatchPulse:FootballDataKey"];

        var diagnostics = new List<ProviderDiagnosticDto>();
        var matches = new List<MatchDto>();

        async Task<List<MatchDto>> RunProvider(string name, Func<Task<List<MatchDto>>> fn)
        {
            var sw = Stopwatch.StartNew();
            try
            {
                var list = await fn();
                sw.Stop();
                diagnostics.Add(new ProviderDiagnosticDto(name, list.Count > 0 ? "ok" : "warn", list.Count, (int)sw.ElapsedMilliseconds, list.Count > 0 ? $"{list.Count} matches" : "0 matches"));
                return list;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
            {
                sw.Stop();
                LogProviderUnavailable(name, ex.Message);
                diagnostics.Add(new ProviderDiagnosticDto(name, "err", 0, (int)sw.ElapsedMilliseconds, "Upstream unavailable"));
                return [];
            }
        }

        var soccerTask = !string.IsNullOrWhiteSpace(apiFootballKey)
            ? RunProvider("API-Football v3", async () =>
            {
                var res = await FetchApiFootballAsync(dateStr, apiFootballKey, ct);
                if (res.Count == 0)
                {
                    // Auto-fallback to unlimited free ESPN Soccer when API-Football daily quota is exhausted
                    return await FetchEspnSoccerAsync(dateStr, ymd, ct);
                }
                return res;
            })
            : RunProvider("ESPN Soccer Global", () => FetchEspnSoccerAsync(dateStr, ymd, ct));

        var nbaTask = RunProvider("ESPN NBA", () => FetchEspnNbaAsync(dateStr, ymd, ct));
        var euroTask = RunProvider("EuroLeague v2", () => FetchEuroLeagueAsync(dateStr, season, ct));

        var tasks = new List<Task<List<MatchDto>>> { soccerTask, nbaTask, euroTask };
        if (!string.IsNullOrWhiteSpace(footballDataKey))
            tasks.Add(RunProvider("Football-Data.org", () => FetchFootballDataAsync(dateStr, footballDataKey, ct)));

        var results = await Task.WhenAll(tasks);
        foreach (var list in results) matches.AddRange(list);

        // Loose deduplication
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        matches = matches.Where(m =>
        {
            var hk = m.Home.Name.Length > 8 ? m.Home.Name[..8] : m.Home.Name;
            var ak = m.Away.Name.Length > 8 ? m.Away.Name[..8] : m.Away.Name;
            return seen.Add($"{m.Sport}|{hk}|{ak}");
        }).ToList();

        // Enrich known referees with self-learned real averages from Neon referee_stats
        if (db is not null && matches.Count > 0)
        {
            try
            {
                var refMap = await db.RefereeStats.AsNoTracking()
                    .Where(x => x.GamesCount > 0)
                    .ToDictionaryAsync(x => x.RefereeName, StringComparer.OrdinalIgnoreCase, ct);
                if (refMap.Count > 0)
                {
                    for (var i = 0; i < matches.Count; i++)
                    {
                        var m = matches[i];
                        if (m.Referee.IsEstimated || string.IsNullOrWhiteSpace(m.Referee.Name)) continue;
                        if (refMap.TryGetValue(m.Referee.Name.Trim(), out var learned))
                        {
                            var avgY = Math.Round((double)learned.TotalYellows / learned.GamesCount, 2);
                            var avgR = Math.Round((double)learned.TotalReds / learned.GamesCount, 2);
                            var avgF = Math.Round((double)learned.TotalFouls / learned.GamesCount, 1);
                            var avgP = Math.Round((double)learned.TotalPenalties / learned.GamesCount, 2);
                            var strict = Math.Clamp((int)Math.Round((avgY / 6.2) * 65 + (avgR / 0.45) * 20 + (avgP / 0.6) * 15), 22, 96);
                            matches[i] = m with
                            {
                                Referee = m.Referee with
                                {
                                    GamesOfficiated = learned.GamesCount,
                                    YellowPerGame = avgY,
                                    RedPerGame = avgR,
                                    FoulsPerGame = avgF > 0 ? avgF : m.Referee.FoulsPerGame,
                                    PenaltiesPerGame = avgP,
                                    Strictness = strict,
                                    StatsEstimated = false
                                }
                            };
                        }
                    }
                }
            }
            catch (Exception ex) when (ex is InvalidOperationException or Npgsql.NpgsqlException)
            {
                LogProviderUnavailable("Neon referee_stats load", ex.Message);
            }
        }

        return (matches, diagnostics);
    }

    private static readonly TimeZoneInfo AthensTz = GetAthensTimeZone();

    private static TimeZoneInfo GetAthensTimeZone()
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById("Europe/Athens"); }
        catch (TimeZoneNotFoundException)
        {
            try { return TimeZoneInfo.FindSystemTimeZoneById("GTB Standard Time"); }
            catch (TimeZoneNotFoundException) { return TimeZoneInfo.Local; }
        }
    }

    private static string FormatTime(string? iso)
    {
        if (string.IsNullOrEmpty(iso)) return "—";
        return DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var dto)
            ? TimeZoneInfo.ConvertTime(dto, AthensTz).ToString("HH:mm", CultureInfo.InvariantCulture)
            : "—";
    }

    private async Task<List<MatchDto>> FetchEspnSoccerAsync(string dateStr, string ymd, CancellationToken ct)
    {
        using var doc = await FetchJsonAsync($"https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates={ymd}&limit=500", null, ct);
        if (doc is null || !doc.RootElement.TryGetProperty("events", out var events) || events.ValueKind != JsonValueKind.Array)
            return [];

        // Preload cached football teams from Neon DB (free, instant)
        var cachedByName = new Dictionary<string, TeamStatsDto>(StringComparer.OrdinalIgnoreCase);
        if (db is not null)
        {
            try
            {
                var cutoff = DateTimeOffset.UtcNow.AddDays(-7);
                var rows = await db.TeamStatsCache.AsNoTracking()
                    .Where(x => x.Sport == "football" && x.UpdatedAt >= cutoff)
                    .ToListAsync(ct);
                foreach (var row in rows)
                {
                    var dto = JsonSerializer.Deserialize<TeamStatsDto>(row.PayloadJson, TeamJsonOpts);
                    if (dto is not null && dto.Last5 is { Count: > 0 } && !cachedByName.ContainsKey(row.TeamName))
                        cachedByName[row.TeamName] = dto;
                }
            }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException or Npgsql.NpgsqlException)
            {
                LogProviderUnavailable("Neon TeamStatsCache preload", ex.Message);
            }
        }

        // Preload OpenLigaDB Bundesliga once if any German match is present
        JsonDocument? openLigaDoc = null;
        var openLigaTried = false;
        var espnScheduleFetches = 0;
        const int maxEspnScheduleFetches = 30;

        async Task SaveTeamCacheAsync(string key, string teamName, TeamStatsDto built)
        {
            if (db is null) return;
            try
            {
                var json = JsonSerializer.Serialize(built, TeamJsonOpts);
                var existing = await db.TeamStatsCache.FirstOrDefaultAsync(x => x.Key == key, ct);
                if (existing is null)
                {
                    db.TeamStatsCache.Add(new TeamStatsCacheEntity
                    {
                        Key = key, Sport = "football", TeamName = teamName,
                        Season = dateStr[..4], PayloadJson = json, UpdatedAt = DateTimeOffset.UtcNow
                    });
                }
                else
                {
                    existing.PayloadJson = json;
                    existing.UpdatedAt = DateTimeOffset.UtcNow;
                }
                await db.SaveChangesAsync(ct);
            }
            catch (Exception ex) when (ex is DbUpdateException or InvalidOperationException or Npgsql.NpgsqlException)
            {
                LogProviderUnavailable("Neon ESPN TeamStatsCache write", ex.Message);
            }
        }

        async Task<TeamStatsDto> ResolveEspnTeamAsync(string? teamId, string teamName, string leagueSlug, string? logoUrl)
        {
            if (cachedByName.TryGetValue(teamName, out var cached))
                return cached with { LogoUrl = logoUrl };

            // 1. Free unlimited ESPN Soccer team schedule (cached permanently in Neon team_stats_cache)
            if (!string.IsNullOrWhiteSpace(teamId) && espnScheduleFetches < maxEspnScheduleFetches)
            {
                espnScheduleFetches++;
                using var schDoc = await FetchJsonAsync($"https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/{Uri.EscapeDataString(teamId)}/schedule", null, ct);
                if (schDoc is not null && schDoc.RootElement.TryGetProperty("events", out var schEvents) && schEvents.ValueKind == JsonValueKind.Array)
                {
                    var finished = new List<(string Date, string Opp, bool IsHome, int Gf, int Ga)>();
                    foreach (var se in schEvents.EnumerateArray())
                    {
                        if (!se.TryGetProperty("competitions", out var scs) || scs.GetArrayLength() == 0) continue;
                        var sc = scs[0];
                        var state = sc.TryGetProperty("status", out var stObj) && stObj.TryGetProperty("type", out var tpObj) && tpObj.TryGetProperty("state", out var steObj) ? steObj.GetString() : null;
                        if (!string.Equals(state, "post", StringComparison.OrdinalIgnoreCase)) continue;
                        var rawD = se.TryGetProperty("date", out var dObj) ? dObj.GetString() : null;
                        var athensD = FormatAthensDate(rawD);
                        if (string.IsNullOrEmpty(athensD) || string.Compare(athensD, dateStr, StringComparison.Ordinal) >= 0) continue;
                        if (!sc.TryGetProperty("competitors", out var compsArr) || compsArr.GetArrayLength() < 2) continue;

                        JsonElement? myEl = null, oppEl = null;
                        foreach (var ce in compsArr.EnumerateArray())
                        {
                            var cid = ce.TryGetProperty("team", out var tObj) && tObj.TryGetProperty("id", out var idObj) ? idObj.GetString() : null;
                            if (string.Equals(cid, teamId, StringComparison.Ordinal)) myEl = ce;
                            else oppEl = ce;
                        }
                        if (myEl is null || oppEl is null) continue;
                        var isHome = myEl.Value.TryGetProperty("homeAway", out var haObj) && string.Equals(haObj.GetString(), "home", StringComparison.OrdinalIgnoreCase);
                        var oppName = oppEl.Value.TryGetProperty("team", out var otObj) && otObj.TryGetProperty("displayName", out var onObj) ? onObj.GetString() ?? "Opponent" : "Opponent";

                        static int? ReadScore(JsonElement compEl)
                        {
                            if (!compEl.TryGetProperty("score", out var sObj)) return null;
                            if (sObj.ValueKind == JsonValueKind.Number) return sObj.GetInt32();
                            if (sObj.ValueKind == JsonValueKind.String && int.TryParse(sObj.GetString(), out var si)) return si;
                            if (sObj.ValueKind == JsonValueKind.Object && sObj.TryGetProperty("value", out var vObj) && vObj.ValueKind == JsonValueKind.Number) return (int)Math.Round(vObj.GetDouble());
                            return null;
                        }

                        var gf = ReadScore(myEl.Value);
                        var ga = ReadScore(oppEl.Value);
                        if (gf is null || ga is null) continue;
                        finished.Add((athensD, oppName, isHome, gf.Value, ga.Value));
                    }

                    var last5Games = finished.OrderByDescending(x => x.Date, StringComparer.Ordinal).Take(5).ToList();
                    if (last5Games.Count > 0)
                    {
                        var last5 = new List<RecentGameDto>();
                        var form = new List<string>();
                        int gfSum = 0, gaSum = 0, pts = 0, o25 = 0, btts = 0, cs = 0;
                        foreach (var g in last5Games)
                        {
                            var res = g.Gf > g.Ga ? "W" : g.Gf == g.Ga ? "D" : "L";
                            form.Add(res);
                            pts += res == "W" ? 3 : res == "D" ? 1 : 0;
                            gfSum += g.Gf; gaSum += g.Ga;
                            if (g.Gf + g.Ga >= 3) o25++;
                            if (g.Gf > 0 && g.Ga > 0) btts++;
                            if (g.Ga == 0) cs++;
                            last5.Add(new RecentGameDto(g.Date, g.Opp, g.IsHome ? "H" : "A", g.Gf, g.Ga, $"{g.Gf}-{g.Ga}", res));
                        }
                        var cnt = Math.Max(1, last5.Count);
                        var ppg = Math.Round((double)pts / cnt, 2);
                        var gfAvg = Math.Round((double)gfSum / cnt, 2);
                        var gaAvg = Math.Round((double)gaSum / cnt, 2);
                        var built = new TeamStatsDto(
                            Name: teamName, ShortName: DataCatalog.Abbr(teamName), Color: DataCatalog.GetColor(teamName),
                            Strength: Math.Clamp((int)Math.Round(66 + (ppg / 3.0) * 20 + (gfAvg - gaAvg) * 3.5), 55, 95),
                            Form: form, PointsPerGame: ppg, GoalsForAvg: gfAvg, GoalsAgainstAvg: gaAvg, XgForAvg: gfAvg, XgAgainstAvg: gaAvg,
                            Over25Pct: (int)Math.Round((double)o25 / cnt * 100), BttsPct: (int)Math.Round((double)btts / cnt * 100), CleanSheetPct: (int)Math.Round((double)cs / cnt * 100),
                            Last5: last5, LogoUrl: logoUrl
                        );
                        cachedByName[teamName] = built;
                        await SaveTeamCacheAsync($"espn-fb-team-{teamId}", teamName, built);
                        return built;
                    }
                }
            }

            // 2. Fallback: OpenLigaDB Bundesliga
            var isBl = leagueSlug.Contains("GERMAN-BUNDESLIGA", StringComparison.OrdinalIgnoreCase)
                || leagueSlug.Contains("ger.1", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Bayern", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Dortmund", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Leverkusen", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Leipzig", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Frankfurt", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Stuttgart", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Mainz", StringComparison.OrdinalIgnoreCase);

            if (isBl)
            {
                if (!openLigaTried)
                {
                    openLigaTried = true;
                    openLigaDoc = await FetchJsonAsync("https://api.openligadb.de/getmatchdata/bl1", null, ct);
                }
                if (openLigaDoc is not null && openLigaDoc.RootElement.ValueKind == JsonValueKind.Array)
                {
                    var olGames = openLigaDoc.RootElement.EnumerateArray()
                        .Where(m =>
                        {
                            var fin = m.TryGetProperty("matchIsFinished", out var mf) && mf.GetBoolean();
                            if (!fin) return false;
                            var t1 = m.TryGetProperty("team1", out var e1) && e1.TryGetProperty("teamName", out var n1) ? n1.GetString() ?? "" : "";
                            var t2 = m.TryGetProperty("team2", out var e2) && e2.TryGetProperty("teamName", out var n2) ? n2.GetString() ?? "" : "";
                            return t1.Contains(teamName, StringComparison.OrdinalIgnoreCase) || t2.Contains(teamName, StringComparison.OrdinalIgnoreCase)
                                || (teamName.Contains(t1, StringComparison.OrdinalIgnoreCase) && t1.Length > 4)
                                || (teamName.Contains(t2, StringComparison.OrdinalIgnoreCase) && t2.Length > 4);
                        })
                        .TakeLast(5)
                        .Reverse()
                        .ToList();

                    if (olGames.Count > 0)
                    {
                        var last5 = new List<RecentGameDto>();
                        var form = new List<string>();
                        int gfSum = 0, gaSum = 0, pts = 0, o25 = 0, btts = 0, cs = 0;
                        foreach (var m in olGames)
                        {
                            var t1 = m.GetProperty("team1").GetProperty("teamName").GetString() ?? "";
                            var t2 = m.GetProperty("team2").GetProperty("teamName").GetString() ?? "";
                            var isHome = t1.Contains(teamName, StringComparison.OrdinalIgnoreCase) || (teamName.Contains(t1, StringComparison.OrdinalIgnoreCase) && t1.Length > 4);
                            int g1 = 0, g2 = 0;
                            if (m.TryGetProperty("matchResults", out var resArr) && resArr.ValueKind == JsonValueKind.Array && resArr.GetArrayLength() > 0)
                            {
                                var finalRes = resArr[resArr.GetArrayLength() - 1];
                                g1 = finalRes.TryGetProperty("pointsTeam1", out var p1) ? p1.GetInt32() : 0;
                                g2 = finalRes.TryGetProperty("pointsTeam2", out var p2) ? p2.GetInt32() : 0;
                            }
                            var gf = isHome ? g1 : g2;
                            var ga = isHome ? g2 : g1;
                            var res = gf > ga ? "W" : gf == ga ? "D" : "L";
                            var dtStr = m.TryGetProperty("matchDateTime", out var md) ? (md.GetString() ?? dateStr) : dateStr;
                            if (dtStr.Length >= 10) dtStr = dtStr[..10];
                            form.Add(res);
                            pts += res == "W" ? 3 : res == "D" ? 1 : 0;
                            gfSum += gf; gaSum += ga;
                            if (gf + ga >= 3) o25++;
                            if (gf > 0 && ga > 0) btts++;
                            if (ga == 0) cs++;
                            last5.Add(new RecentGameDto(dtStr, isHome ? t2 : t1, isHome ? "H" : "A", gf, ga, $"{gf}-{ga}", res));
                        }
                        var cnt = Math.Max(1, last5.Count);
                        var ppg = Math.Round((double)pts / cnt, 2);
                        var gfAvg = Math.Round((double)gfSum / cnt, 2);
                        var gaAvg = Math.Round((double)gaSum / cnt, 2);
                        var built = new TeamStatsDto(
                            Name: teamName, ShortName: DataCatalog.Abbr(teamName), Color: DataCatalog.GetColor(teamName),
                            Strength: Math.Clamp((int)Math.Round(66 + (ppg / 3.0) * 20 + (gfAvg - gaAvg) * 3.5), 55, 95),
                            Form: form, PointsPerGame: ppg, GoalsForAvg: gfAvg, GoalsAgainstAvg: gaAvg, XgForAvg: gfAvg, XgAgainstAvg: gaAvg,
                            Over25Pct: (int)Math.Round((double)o25 / cnt * 100), BttsPct: (int)Math.Round((double)btts / cnt * 100), CleanSheetPct: (int)Math.Round((double)cs / cnt * 100),
                            Last5: last5, LogoUrl: logoUrl
                        );
                        cachedByName[teamName] = built;
                        await SaveTeamCacheAsync($"ol-fb-{teamName.ToLowerInvariant().Replace(' ', '-')}", teamName, built);
                        return built;
                    }
                }
            }

            return DataCatalog.BuildNeutralFootballTeam(teamName) with { LogoUrl = logoUrl };
        }

        var list = new List<MatchDto>();
        foreach (var ev in events.EnumerateArray())
        {
            if (!ev.TryGetProperty("competitions", out var comps) || comps.GetArrayLength() == 0) continue;
            var comp = comps[0];
            if (!comp.TryGetProperty("competitors", out var cArr) || cArr.GetArrayLength() < 2) continue;

            var homeEl = cArr[0];
            var awayEl = cArr[1];
            foreach (var c in cArr.EnumerateArray())
            {
                if (c.TryGetProperty("homeAway", out var ha))
                {
                    if (ha.GetString() == "home") homeEl = c;
                    else if (ha.GetString() == "away") awayEl = c;
                }
            }

            var id = ev.TryGetProperty("id", out var idEl) ? idEl.GetString() ?? Guid.NewGuid().ToString("N") : Guid.NewGuid().ToString("N");
            var homeName = homeEl.TryGetProperty("team", out var ht) && ht.TryGetProperty("displayName", out var hn) ? hn.GetString() ?? "Home" : "Home";
            var awayName = awayEl.TryGetProperty("team", out var at) && at.TryGetProperty("displayName", out var an) ? an.GetString() ?? "Away" : "Away";
            var slug = ev.TryGetProperty("league", out var lgEl) && lgEl.TryGetProperty("slug", out var lsl) && !string.IsNullOrWhiteSpace(lsl.GetString())
                ? lsl.GetString()!
                : (comp.TryGetProperty("league", out var clg) && clg.TryGetProperty("slug", out var clsl) && !string.IsNullOrWhiteSpace(clsl.GetString())
                    ? clsl.GetString()!
                    : (ev.TryGetProperty("season", out var sea) && sea.TryGetProperty("slug", out var sl) ? sl.GetString() ?? "intl" : "intl"));
            var lNameFallback = ev.TryGetProperty("league", out var lgEl2) && lgEl2.TryGetProperty("name", out var lnm) ? lnm.GetString() : null;
            var lMeta = DataCatalog.ResolveLeague(slug, lNameFallback);
            var stState = ev.TryGetProperty("status", out var st) && st.TryGetProperty("type", out var tp) && tp.TryGetProperty("state", out var ste) ? ste.GetString() : "pre";
            var stClock = ev.TryGetProperty("status", out var st2) && st2.TryGetProperty("displayClock", out var dck) ? dck.GetString() : null;
            var status = stState == "in" ? "live" : stState == "post" ? "finished" : "upcoming";
            var venueName = comp.TryGetProperty("venue", out var vObj) && vObj.TryGetProperty("fullName", out var vfn) && !string.IsNullOrWhiteSpace(vfn.GetString()) ? vfn.GetString()! : $"{homeName} Stadium";

            var rng = new DeterministicRng($"espn-fb-{id}");
            var opps = new[] { homeName, awayName };
            ScoreDto? score = null;
            if (status != "upcoming")
            {
                _ = int.TryParse(homeEl.TryGetProperty("score", out var hs) ? hs.GetString() : "0", out var hVal);
                _ = int.TryParse(awayEl.TryGetProperty("score", out var ascore) ? ascore.GetString() : "0", out var aVal);
                score = new ScoreDto(hVal, aVal);
            }

            var rawDate = ev.TryGetProperty("date", out var dEl) ? dEl.GetString() : null;
            if (!string.IsNullOrEmpty(rawDate) &&
                DateTimeOffset.TryParse(rawDate, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var dtoUtc))
            {
                var athensDate = TimeZoneInfo.ConvertTime(dtoUtc, AthensTz).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                if (!string.Equals(athensDate, dateStr, StringComparison.Ordinal))
                    continue;
            }

            string? refName = null;
            if (list.Count < 10 && slug.Contains('.'))
            {
                using var sumDoc = await FetchJsonAsync($"https://site.api.espn.com/apis/site/v2/sports/soccer/{Uri.EscapeDataString(slug)}/summary?event={Uri.EscapeDataString(id)}", null, ct);
                if (sumDoc is not null && sumDoc.RootElement.TryGetProperty("gameInfo", out var gi) && gi.TryGetProperty("officials", out var offs) && offs.GetArrayLength() > 0)
                    refName = offs[0].TryGetProperty("displayName", out var dn) ? dn.GetString() : null;
            }

            var hLogo = homeEl.TryGetProperty("team", out var htL) && htL.TryGetProperty("logo", out var hl) ? hl.GetString() : null;
            var aLogo = awayEl.TryGetProperty("team", out var atL) && atL.TryGetProperty("logo", out var al) ? al.GetString() : null;
            var hTeamId = homeEl.TryGetProperty("team", out var htId) && htId.TryGetProperty("id", out var htidEl) ? htidEl.GetString() : null;
            var aTeamId = awayEl.TryGetProperty("team", out var atId) && atId.TryGetProperty("id", out var atidEl) ? atidEl.GetString() : null;

            var homeTeam = await ResolveEspnTeamAsync(hTeamId, homeName, slug, hLogo);
            var awayTeam = await ResolveEspnTeamAsync(aTeamId, awayName, slug, aLogo);
            var hasRealLast5 = (homeTeam.Last5?.Count ?? 0) > 0 || (awayTeam.Last5?.Count ?? 0) > 0;

            list.Add(new MatchDto(
                Id: $"espn-fb-{id}", Sport: "football", League: lMeta.Name, LeagueSlug: lMeta.Slug,
                Country: lMeta.Country, Flag: lMeta.Flag, Tier: lMeta.Tier,
                Date: dateStr, Time: FormatTime(rawDate),
                Status: status, Minute: status == "live" ? (string.IsNullOrWhiteSpace(stClock) ? "LIVE" : stClock) : null, Score: score,
                Venue: venueName,
                Home: homeTeam,
                Away: awayTeam,
                Referee: DataCatalog.BuildFootballRef(refName ?? "TBA (Model Ref Estimate)", lMeta.Country, 4.4, dateStr, rng, isEstimated: refName is null, statsEstimated: true),
                H2h: [],
                Origin: new OriginDto("LIVE", $"ESPN Soccer API ({lMeta.Slug})", hasRealLast5 ? "Real Last-5 (Neon / OpenLigaDB)" : "Pending real Last-5 stats", refName is not null ? "Official name LIVE from ESPN" : "Official TBA")
            ));
        }

        openLigaDoc?.Dispose();
        return list;
    }

    private static string FormatAthensDate(string? iso)
    {
        if (string.IsNullOrEmpty(iso)) return "";
        return DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var dto)
            ? TimeZoneInfo.ConvertTime(dto, AthensTz).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
            : "";
    }

    private async Task<List<MatchDto>> FetchEspnNbaAsync(string dateStr, string ymd, CancellationToken ct)
    {
        var dt = DateOnly.ParseExact(dateStr, "yyyy-MM-dd", CultureInfo.InvariantCulture);
        var prevYmd = dt.AddDays(-1).ToString("yyyyMMdd", CultureInfo.InvariantCulture);

        // Fetch previous US Eastern day + requested day so early-morning Athens games (00:00-06:00) land on the exact Athens date
        using var docPrev = await FetchJsonAsync($"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={prevYmd}", null, ct);
        using var docCur = await FetchJsonAsync($"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={ymd}", null, ct);

        var rawEvents = new List<JsonElement>();
        if (docPrev is not null && docPrev.RootElement.TryGetProperty("events", out var evPrev) && evPrev.ValueKind == JsonValueKind.Array)
            foreach (var e in evPrev.EnumerateArray()) rawEvents.Add(e);
        if (docCur is not null && docCur.RootElement.TryGetProperty("events", out var evCur) && evCur.ValueKind == JsonValueKind.Array)
            foreach (var e in evCur.EnumerateArray()) rawEvents.Add(e);

        var seenIds = new HashSet<string>(StringComparer.Ordinal);
        var list = new List<MatchDto>();
        foreach (var ev in rawEvents)
        {
            var rawEvDate = ev.TryGetProperty("date", out var dElCheck) ? dElCheck.GetString() : null;
            if (!string.Equals(FormatAthensDate(rawEvDate), dateStr, StringComparison.Ordinal))
                continue;
            var evIdCheck = ev.TryGetProperty("id", out var idChk) ? idChk.GetString() ?? "" : "";
            if (!string.IsNullOrEmpty(evIdCheck) && !seenIds.Add(evIdCheck))
                continue;
            if (!ev.TryGetProperty("competitions", out var comps) || comps.GetArrayLength() == 0) continue;
            var cArr = comps[0].GetProperty("competitors");
            var homeEl = cArr[0];
            var awayEl = cArr[1];
            foreach (var c in cArr.EnumerateArray())
            {
                if (c.TryGetProperty("homeAway", out var ha))
                {
                    if (ha.GetString() == "home") homeEl = c;
                    else if (ha.GetString() == "away") awayEl = c;
                }
            }

            var id = ev.TryGetProperty("id", out var idEl) ? idEl.GetString() ?? Guid.NewGuid().ToString("N") : Guid.NewGuid().ToString("N");
            var homeName = homeEl.GetProperty("team").GetProperty("displayName").GetString() ?? "Home";
            var awayName = awayEl.GetProperty("team").GetProperty("displayName").GetString() ?? "Away";
            var venueName = comps[0].TryGetProperty("venue", out var vObj) && vObj.TryGetProperty("fullName", out var vfn) && !string.IsNullOrWhiteSpace(vfn.GetString())
                ? vfn.GetString()!
                : $"{homeName} Arena";
            var rng = new DeterministicRng($"espn-nba-{id}");
            var opps = new[] { homeName, awayName };
            var stState = ev.TryGetProperty("status", out var st) && st.TryGetProperty("type", out var tp) && tp.TryGetProperty("state", out var ste) ? ste.GetString() : "pre";
            var stClock = ev.TryGetProperty("status", out var st2) && st2.TryGetProperty("displayClock", out var dck) ? dck.GetString() : null;
            var status = stState == "in" ? "live" : stState == "post" ? "finished" : "upcoming";

            ScoreDto? score = null;
            if (status != "upcoming")
            {
                _ = int.TryParse(homeEl.TryGetProperty("score", out var hs) ? hs.GetString() : "0", out var hVal);
                _ = int.TryParse(awayEl.TryGetProperty("score", out var ascore) ? ascore.GetString() : "0", out var aVal);
                score = new ScoreDto(hVal, aVal);
            }

            static (double WinPct, double SplitPct, string Summary) ParseNbaRecord(JsonElement compEl, string splitType)
            {
                double overallPct = 0.5, splitPct = 0.5;
                var summary = "";
                if (compEl.TryGetProperty("records", out var recs) && recs.ValueKind == JsonValueKind.Array)
                {
                    foreach (var r in recs.EnumerateArray())
                    {
                        var rType = r.TryGetProperty("type", out var rt) ? rt.GetString() : null;
                        var rSum = r.TryGetProperty("summary", out var rs) ? rs.GetString() ?? "" : "";
                        var parts = rSum.Split('-');
                        if (parts.Length == 2 && int.TryParse(parts[0], out var w) && int.TryParse(parts[1], out var l) && w + l > 0)
                        {
                            var pct = (double)w / (w + l);
                            if (string.Equals(rType, "total", StringComparison.OrdinalIgnoreCase))
                            {
                                overallPct = pct;
                                summary = rSum;
                            }
                            else if (string.Equals(rType, splitType, StringComparison.OrdinalIgnoreCase))
                            {
                                splitPct = pct;
                            }
                        }
                    }
                }
                return (overallPct, splitPct, summary);
            }

            var (hTot, hSplit, hSum) = ParseNbaRecord(homeEl, "home");
            var (aTot, aSplit, aSum) = ParseNbaRecord(awayEl, "road");

            // Blend 65% overall season win% + 35% home/road split for real team strength
            var hEff = hTot * 0.65 + hSplit * 0.35;
            var aEff = aTot * 0.65 + aSplit * 0.35;
            var hStrength = Math.Clamp((int)Math.Round(66 + hEff * 30), 65, 96);
            var aStrength = Math.Clamp((int)Math.Round(66 + aEff * 30), 65, 96);

            static TeamStatsDto BuildRealNbaTeam(string name, int strength, double winPct, string? logoUrl)
            {
                const double pace = 99.5;
                var ortg = Math.Round(107.0 + winPct * 14.0, 1);
                var drtg = Math.Round(120.5 - winPct * 14.0, 1);
                var ppg = Math.Round((ortg / 100.0) * pace, 1);
                var oppPpg = Math.Round((drtg / 100.0) * pace, 1);
                var wCount = Math.Clamp((int)Math.Round(winPct * 5), 0, 5);
                var form = Enumerable.Range(0, 5).Select(i => i < wCount ? "W" : "L").ToList();
                return new TeamStatsDto(
                    Name: name, ShortName: DataCatalog.Abbr(name), Color: DataCatalog.GetColor(name),
                    Strength: strength, Form: form, FoulsAvg: 19.5,
                    Ppg: ppg, OppPpg: oppPpg, Ortg: ortg, Drtg: drtg, NetRtg: Math.Round(ortg - drtg, 1), Pace: pace,
                    RestDays: 2, IsB2B: false, OverRatePct: 50,
                    Last5: [],
                    LogoUrl: logoUrl
                );
            }

            var hLogo = homeEl.GetProperty("team").TryGetProperty("logo", out var hl) ? hl.GetString() : null;
            var aLogo = awayEl.GetProperty("team").TryGetProperty("logo", out var al) ? al.GetString() : null;

            list.Add(new MatchDto(
                Id: $"espn-nba-{id}", Sport: "nba", League: "NBA", LeagueSlug: "nba",
                Country: "USA", Flag: "🇺🇸", Tier: "NBA",
                Date: dateStr, Time: FormatTime(ev.TryGetProperty("date", out var dEl) ? dEl.GetString() : null),
                Status: status, Minute: status == "live" ? (string.IsNullOrWhiteSpace(stClock) ? "LIVE" : stClock) : null, Score: score,
                Venue: venueName,
                Home: BuildRealNbaTeam(homeName, hStrength, hEff, hLogo),
                Away: BuildRealNbaTeam(awayName, aStrength, aEff, aLogo),
                Referee: DataCatalog.BuildBasketballRef("NBA Crew TBA", "USA", "nba", dateStr, rng, isEstimated: true, statsEstimated: true),
                H2h: [],
                Origin: new OriginDto("LIVE", "ESPN NBA Scoreboard API", $"REAL Season & Home/Road Records ({hSum} vs {aSum})", "Crew TBA — baseline NBA profile")
            ));
        }
        return list;
    }

    private async Task<List<MatchDto>> FetchEuroLeagueAsync(string dateStr, string season, CancellationToken ct)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(season, @"^[EU]\d{4}$"))
            return [];

        using var doc = await FetchJsonAsync($"https://api-live.euroleague.net/v2/competitions/E/seasons/{season}/games?Limit=400", null, ct);
        if (doc is null || !doc.RootElement.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array)
            return [];

        var allGames = new List<(string Date, string Home, string Away, int HScore, int AScore, bool Played, JsonElement Raw)>();
        foreach (var g in data.EnumerateArray())
        {
            var gDate = g.TryGetProperty("date", out var gd) ? gd.GetString() ?? "" : "";
            var homeName = g.TryGetProperty("local", out var loc) && loc.TryGetProperty("club", out var lc) && lc.TryGetProperty("name", out var hn) ? hn.GetString() ?? "Home BC" : "Home BC";
            var awayName = g.TryGetProperty("road", out var rd) && rd.TryGetProperty("club", out var rc) && rc.TryGetProperty("name", out var an) ? an.GetString() ?? "Away BC" : "Away BC";
            var played = g.TryGetProperty("played", out var pl) && pl.GetBoolean();
            var hSc = g.TryGetProperty("local", out var l2) && l2.TryGetProperty("score", out var ls) && ls.ValueKind == JsonValueKind.Number ? ls.GetInt32() : 0;
            var aSc = g.TryGetProperty("road", out var r2) && r2.TryGetProperty("score", out var rs) && rs.ValueKind == JsonValueKind.Number ? rs.GetInt32() : 0;
            allGames.Add((gDate, homeName, awayName, hSc, aSc, played, g));
        }

        var playedBefore = allGames
            .Where(x => x.Played && x.HScore > 0 && x.AScore > 0 && string.Compare(x.Date, dateStr, StringComparison.Ordinal) < 0)
            .OrderByDescending(x => x.Date, StringComparer.Ordinal)
            .ToList();

        TeamStatsDto BuildRealEuroTeam(string teamName, DeterministicRng rng, string[] fallbackOpps)
        {
            var teamGames = playedBefore.Where(x =>
                string.Equals(x.Home, teamName, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(x.Away, teamName, StringComparison.OrdinalIgnoreCase)).ToList();

            if (teamGames.Count == 0)
                return DataCatalog.BuildNeutralBasketballTeam(teamName, "euroleague", 80);

            int wins = 0;
            double totalPf = 0, totalPa = 0;
            foreach (var tg in teamGames)
            {
                var isHome = string.Equals(tg.Home, teamName, StringComparison.OrdinalIgnoreCase);
                var pf = isHome ? tg.HScore : tg.AScore;
                var pa = isHome ? tg.AScore : tg.HScore;
                if (pf > pa) wins++;
                totalPf += pf;
                totalPa += pa;
            }

            var last5Games = teamGames.Take(5).ToList();
            var winPct = (double)wins / teamGames.Count;
            var netDiff = (totalPf - totalPa) / teamGames.Count;
            var last5Wins = last5Games.Count(tg =>
            {
                var isHome = string.Equals(tg.Home, teamName, StringComparison.OrdinalIgnoreCase);
                return isHome ? tg.HScore > tg.AScore : tg.AScore > tg.HScore;
            });
            var last5Pct = (double)last5Wins / last5Games.Count;

            var ppg = Math.Round(last5Games.Average(tg => string.Equals(tg.Home, teamName, StringComparison.OrdinalIgnoreCase) ? tg.HScore : tg.AScore), 1);
            var oppPpg = Math.Round(last5Games.Average(tg => string.Equals(tg.Home, teamName, StringComparison.OrdinalIgnoreCase) ? tg.AScore : tg.HScore), 1);
            const double pace = 71.0;
            var ortg = Math.Round((ppg / pace) * 100.0, 1);
            var drtg = Math.Round((oppPpg / pace) * 100.0, 1);
            var strength = Math.Clamp((int)Math.Round(70 + winPct * 16 + netDiff * 0.65 + (last5Pct - 0.5) * 6), 65, 96);

            var form = last5Games.Select(tg =>
            {
                var isHome = string.Equals(tg.Home, teamName, StringComparison.OrdinalIgnoreCase);
                return (isHome ? tg.HScore > tg.AScore : tg.AScore > tg.HScore) ? "W" : "L";
            }).ToList();

            var last5 = last5Games.Select(tg =>
            {
                var isHome = string.Equals(tg.Home, teamName, StringComparison.OrdinalIgnoreCase);
                var pf = isHome ? tg.HScore : tg.AScore;
                var pa = isHome ? tg.AScore : tg.HScore;
                var opp = isHome ? tg.Away : tg.Home;
                var d = tg.Date.Length >= 10 ? tg.Date[..10] : dateStr;
                return new RecentGameDto(
                    Date: d, Opponent: opp, Venue: isHome ? "H" : "A",
                    Gf: pf, Ga: pa, Score: $"{pf}-{pa}", Result: pf > pa ? "W" : "L"
                );
            }).ToList();

            var overCount = last5Games.Count(tg => tg.HScore + tg.AScore >= 161);
            return new TeamStatsDto(
                Name: teamName, ShortName: DataCatalog.Abbr(teamName), Color: DataCatalog.GetColor(teamName),
                Strength: strength, Form: form, FoulsAvg: 20.5,
                Ppg: ppg, OppPpg: oppPpg, Ortg: ortg, Drtg: drtg, NetRtg: Math.Round(ortg - drtg, 1), Pace: pace,
                RestDays: 3, IsB2B: false, OverRatePct: (int)Math.Round((double)overCount / last5Games.Count * 100),
                Last5: last5
            );
        }

        var list = new List<MatchDto>();
        foreach (var ag in allGames)
        {
            var g = ag.Raw;
            var gDate = ag.Date;
            var gUtcDate = g.TryGetProperty("utcDate", out var gud) && !string.IsNullOrWhiteSpace(gud.GetString()) ? gud.GetString() : gDate;
            if (!string.Equals(FormatAthensDate(gUtcDate), dateStr, StringComparison.Ordinal)) continue;

            var code = g.TryGetProperty("gameCode", out var gc) ? gc.GetInt32() : 0;
            var homeName = ag.Home;
            var awayName = ag.Away;
            var venueName = g.TryGetProperty("venue", out var vEl) && vEl.TryGetProperty("name", out var vn) && !string.IsNullOrWhiteSpace(vn.GetString()) ? vn.GetString()! : $"{homeName} Arena";
            var played = ag.Played;
            var rng = new DeterministicRng($"el-{season}-{code}");
            var opps = new[] { homeName, awayName };
            var refNames = new List<string>();

            foreach (var rKey in new[] { "referee1", "referee2", "referee3" })
            {
                if (g.TryGetProperty(rKey, out var rObj) && rObj.ValueKind == JsonValueKind.Object && rObj.TryGetProperty("name", out var rNameEl) && !string.IsNullOrWhiteSpace(rNameEl.GetString()))
                    refNames.Add(rNameEl.GetString()!);
            }

            if (refNames.Count == 0 && played)
            {
                using var box = await FetchJsonAsync($"https://live.euroleague.net/api/Boxscore?gamecode={code}&seasoncode={season}", null, ct);
                if (box is not null && box.RootElement.TryGetProperty("Referees", out var refs) && refs.ValueKind == JsonValueKind.Array)
                {
                    foreach (var r in refs.EnumerateArray())
                    {
                        if (r.TryGetProperty("Name", out var rn) && !string.IsNullOrWhiteSpace(rn.GetString()))
                            refNames.Add(rn.GetString()!);
                    }
                }
            }

            var realH2h = playedBefore
                .Where(x =>
                    (string.Equals(x.Home, homeName, StringComparison.OrdinalIgnoreCase) && string.Equals(x.Away, awayName, StringComparison.OrdinalIgnoreCase)) ||
                    (string.Equals(x.Home, awayName, StringComparison.OrdinalIgnoreCase) && string.Equals(x.Away, homeName, StringComparison.OrdinalIgnoreCase)))
                .Take(4)
                .Select(x => new H2hDto(
                    Date: x.Date.Length >= 10 ? x.Date[..10] : dateStr,
                    Venue: x.Home,
                    HomeScore: x.HScore,
                    AwayScore: x.AScore,
                    CardsOrFouls: 41
                ))
                .ToList();

            var elHomeLogo = g.TryGetProperty("local", out var lImg) && lImg.TryGetProperty("club", out var lcImg) && lcImg.TryGetProperty("images", out var li) && li.TryGetProperty("crest", out var lcr) ? lcr.GetString() : null;
            var elAwayLogo = g.TryGetProperty("road", out var rImg) && rImg.TryGetProperty("club", out var rcImg) && rcImg.TryGetProperty("images", out var ri) && ri.TryGetProperty("crest", out var rcr) ? rcr.GetString() : null;

            list.Add(new MatchDto(
                Id: $"el-{season}-{code}", Sport: "euroleague", League: "EuroLeague", LeagueSlug: "euroleague",
                Country: "Europe", Flag: "🇪🇺", Tier: "EL", Date: dateStr, Time: FormatTime(gUtcDate),
                Status: played ? "finished" : "upcoming",
                Minute: null,
                Score: played && ag.HScore > 0 ? new ScoreDto(ag.HScore, ag.AScore) : null,
                Venue: venueName,
                Home: BuildRealEuroTeam(homeName, rng, opps) with { LogoUrl = elHomeLogo },
                Away: BuildRealEuroTeam(awayName, rng, opps) with { LogoUrl = elAwayLogo },
                Referee: DataCatalog.BuildBasketballRef(refNames.FirstOrDefault() ?? "EuroLeague Crew TBA", "Europe", "euroleague", dateStr, rng, crew: refNames.Skip(1).Take(2).ToList(), isEstimated: refNames.Count == 0, statsEstimated: true),
                H2h: realH2h,
                Origin: new OriginDto("LIVE", $"EuroLeague API v2 ({season})", "REAL Last-5 & Season Results (EuroLeague v2)", refNames.Count > 0 ? "Crew names LIVE from EuroLeague API" : "Crew TBA")
            ));
        }
        return list;
    }

    private async Task<List<MatchDto>> FetchApiFootballAsync(string dateStr, string apiKey, CancellationToken ct)
    {
        var headers = new Dictionary<string, string> { ["x-apisports-key"] = apiKey };
        using var doc = await FetchJsonAsync($"https://v3.football.api-sports.io/fixtures?date={dateStr}&timezone=Europe/Athens", headers, ct);
        if (doc is null || !doc.RootElement.TryGetProperty("response", out var resp) || resp.ValueKind != JsonValueKind.Array)
            return [];

        var list = new List<MatchDto>();
        var teamFetchesUsed = 0;
        const int maxTeamFetchesPerSync = 6; // Protects API-Football free quota (100 req/day)
        var espnScheduleUsed = 0;
        const int maxEspnSchedulePerSync = 40;

        // 1. Preload ALL cached football teams from Neon DB (free, instant, covers API-Football + ESPN + OpenLigaDB + TheSportsDB)
        var cachedByName = new Dictionary<string, TeamStatsDto>(StringComparer.OrdinalIgnoreCase);
        if (db is not null)
        {
            try
            {
                var cutoff = DateTimeOffset.UtcNow.AddDays(-7);
                var rows = await db.TeamStatsCache.AsNoTracking()
                    .Where(x => x.Sport == "football" && x.UpdatedAt >= cutoff)
                    .ToListAsync(ct);
                foreach (var row in rows)
                {
                    var dto = JsonSerializer.Deserialize<TeamStatsDto>(row.PayloadJson, TeamJsonOpts);
                    if (dto is not null && dto.Last5 is { Count: > 0 } && !cachedByName.ContainsKey(row.TeamName))
                        cachedByName[row.TeamName] = dto;
                }
            }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException or Npgsql.NpgsqlException)
            {
                LogProviderUnavailable("Neon TeamStatsCache preload (apifb)", ex.Message);
            }
        }

        // 2. Preload free ESPN scoreboard once to map teamName -> espnTeamId (zero API-Football quota)
        var espnIdByName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var ymd = dateStr.Replace("-", "", StringComparison.Ordinal);
        using (var espnDoc = await FetchJsonAsync($"https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates={ymd}&limit=500", null, ct))
        {
            if (espnDoc is not null && espnDoc.RootElement.TryGetProperty("events", out var evs) && evs.ValueKind == JsonValueKind.Array)
            {
                foreach (var ev in evs.EnumerateArray())
                {
                    if (!ev.TryGetProperty("competitions", out var comps) || comps.GetArrayLength() == 0) continue;
                    if (!comps[0].TryGetProperty("competitors", out var carr)) continue;
                    foreach (var ce in carr.EnumerateArray())
                    {
                        if (!ce.TryGetProperty("team", out var tObj)) continue;
                        var tid = tObj.TryGetProperty("id", out var idEl) ? idEl.GetString() : null;
                        var dName = tObj.TryGetProperty("displayName", out var dnEl) ? dnEl.GetString() : null;
                        var sName = tObj.TryGetProperty("shortDisplayName", out var snEl) ? snEl.GetString() : null;
                        if (!string.IsNullOrEmpty(tid) && !string.IsNullOrEmpty(dName))
                            espnIdByName.TryAdd(dName, tid);
                        if (!string.IsNullOrEmpty(tid) && !string.IsNullOrEmpty(sName))
                            espnIdByName.TryAdd(sName, tid);
                    }
                }
            }
        }

        string? FindEspnTeamId(string name)
        {
            if (espnIdByName.TryGetValue(name, out var exact)) return exact;
            var norm = name.Replace(" FC", "", StringComparison.OrdinalIgnoreCase).Replace(" AFC", "", StringComparison.OrdinalIgnoreCase).Trim();
            if (espnIdByName.TryGetValue(norm, out var trimmed)) return trimmed;
            if (norm.Length >= 4)
            {
                foreach (var kv in espnIdByName)
                {
                    if (kv.Key.Contains(norm, StringComparison.OrdinalIgnoreCase) || (kv.Key.Length >= 5 && norm.Contains(kv.Key, StringComparison.OrdinalIgnoreCase)))
                        return kv.Value;
                }
            }
            return null;
        }

        async Task<TeamStatsDto> ResolveRealFootballTeamAsync(int teamId, string teamName, string[] opps, DeterministicRng rng)
        {
            // Fast hit from preloaded Neon cache (any provider)
            if (cachedByName.TryGetValue(teamName, out var preCached))
                return preCached;

            var cacheKey = $"fb-team-{teamId}";

            // Free unlimited ESPN Soccer team schedule (0 API-Football quota!)
            var espnId = FindEspnTeamId(teamName);
            if (!string.IsNullOrEmpty(espnId) && espnScheduleUsed < maxEspnSchedulePerSync)
            {
                espnScheduleUsed++;
                using var schDoc = await FetchJsonAsync($"https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/{Uri.EscapeDataString(espnId)}/schedule", null, ct);
                if (schDoc is not null && schDoc.RootElement.TryGetProperty("events", out var schEvents) && schEvents.ValueKind == JsonValueKind.Array)
                {
                    var finished = new List<(string Date, string Opp, bool IsHome, int Gf, int Ga)>();
                    foreach (var se in schEvents.EnumerateArray())
                    {
                        if (!se.TryGetProperty("competitions", out var scs) || scs.GetArrayLength() == 0) continue;
                        var sc = scs[0];
                        var state = sc.TryGetProperty("status", out var stObj) && stObj.TryGetProperty("type", out var tpObj) && tpObj.TryGetProperty("state", out var steObj) ? steObj.GetString() : null;
                        if (!string.Equals(state, "post", StringComparison.OrdinalIgnoreCase)) continue;
                        var rawD = se.TryGetProperty("date", out var dObj) ? dObj.GetString() : null;
                        var athensD = FormatAthensDate(rawD);
                        if (string.IsNullOrEmpty(athensD) || string.Compare(athensD, dateStr, StringComparison.Ordinal) >= 0) continue;
                        if (!sc.TryGetProperty("competitors", out var compsArr) || compsArr.GetArrayLength() < 2) continue;

                        JsonElement? myEl = null, oppEl = null;
                        foreach (var ce in compsArr.EnumerateArray())
                        {
                            var cid = ce.TryGetProperty("team", out var tObj) && tObj.TryGetProperty("id", out var idObj) ? idObj.GetString() : null;
                            if (string.Equals(cid, espnId, StringComparison.Ordinal)) myEl = ce;
                            else oppEl = ce;
                        }
                        if (myEl is null || oppEl is null) continue;
                        var isHome = myEl.Value.TryGetProperty("homeAway", out var haObj) && string.Equals(haObj.GetString(), "home", StringComparison.OrdinalIgnoreCase);
                        var oppName = oppEl.Value.TryGetProperty("team", out var otObj) && otObj.TryGetProperty("displayName", out var onObj) ? onObj.GetString() ?? "Opponent" : "Opponent";

                        static int? ReadSc(JsonElement compEl)
                        {
                            if (!compEl.TryGetProperty("score", out var sObj)) return null;
                            if (sObj.ValueKind == JsonValueKind.Number) return sObj.GetInt32();
                            if (sObj.ValueKind == JsonValueKind.String && int.TryParse(sObj.GetString(), out var si)) return si;
                            if (sObj.ValueKind == JsonValueKind.Object && sObj.TryGetProperty("value", out var vObj) && vObj.ValueKind == JsonValueKind.Number) return (int)Math.Round(vObj.GetDouble());
                            return null;
                        }

                        var gf = ReadSc(myEl.Value);
                        var ga = ReadSc(oppEl.Value);
                        if (gf is null || ga is null) continue;
                        finished.Add((athensD, oppName, isHome, gf.Value, ga.Value));
                    }

                    var last5Games = finished.OrderByDescending(x => x.Date, StringComparer.Ordinal).Take(5).ToList();
                    if (last5Games.Count > 0)
                    {
                        var last5 = new List<RecentGameDto>();
                        var form = new List<string>();
                        int gfSum = 0, gaSum = 0, pts = 0, o25 = 0, btts = 0, cs = 0;
                        foreach (var g in last5Games)
                        {
                            var res = g.Gf > g.Ga ? "W" : g.Gf == g.Ga ? "D" : "L";
                            form.Add(res);
                            pts += res == "W" ? 3 : res == "D" ? 1 : 0;
                            gfSum += g.Gf; gaSum += g.Ga;
                            if (g.Gf + g.Ga >= 3) o25++;
                            if (g.Gf > 0 && g.Ga > 0) btts++;
                            if (g.Ga == 0) cs++;
                            last5.Add(new RecentGameDto(g.Date, g.Opp, g.IsHome ? "H" : "A", g.Gf, g.Ga, $"{g.Gf}-{g.Ga}", res));
                        }
                        var cnt = Math.Max(1, last5.Count);
                        var ppg = Math.Round((double)pts / cnt, 2);
                        var gfAvg = Math.Round((double)gfSum / cnt, 2);
                        var gaAvg = Math.Round((double)gaSum / cnt, 2);
                        var built = new TeamStatsDto(
                            Name: teamName, ShortName: DataCatalog.Abbr(teamName), Color: DataCatalog.GetColor(teamName),
                            Strength: Math.Clamp((int)Math.Round(66 + (ppg / 3.0) * 20 + (gfAvg - gaAvg) * 3.5), 55, 95),
                            Form: form, PointsPerGame: ppg, GoalsForAvg: gfAvg, GoalsAgainstAvg: gaAvg, XgForAvg: gfAvg, XgAgainstAvg: gaAvg,
                            Over25Pct: (int)Math.Round((double)o25 / cnt * 100), BttsPct: (int)Math.Round((double)btts / cnt * 100), CleanSheetPct: (int)Math.Round((double)cs / cnt * 100),
                            Last5: last5
                        );
                        cachedByName[teamName] = built;
                        if (db is not null)
                        {
                            try
                            {
                                var json = JsonSerializer.Serialize(built, TeamJsonOpts);
                                var row = await db.TeamStatsCache.FirstOrDefaultAsync(x => x.Key == cacheKey, ct);
                                if (row is null)
                                    db.TeamStatsCache.Add(new TeamStatsCacheEntity { Key = cacheKey, Sport = "football", TeamName = teamName, Season = dateStr[..4], PayloadJson = json, UpdatedAt = DateTimeOffset.UtcNow });
                                else
                                {
                                    row.PayloadJson = json;
                                    row.UpdatedAt = DateTimeOffset.UtcNow;
                                }
                                await db.SaveChangesAsync(ct);
                            }
                            catch (Exception ex) when (ex is DbUpdateException or InvalidOperationException or Npgsql.NpgsqlException)
                            {
                                LogProviderUnavailable("Neon ESPN-mapped cache write", ex.Message);
                            }
                        }
                        return built;
                    }
                }
            }

            if (db is not null && teamId > 0)
            {
                try
                {
                    var cachedRow = await db.TeamStatsCache.AsNoTracking().FirstOrDefaultAsync(x => x.Key == cacheKey, ct);
                    if (cachedRow is not null && (DateTimeOffset.UtcNow - cachedRow.UpdatedAt).TotalHours < 24)
                    {
                        var dto = JsonSerializer.Deserialize<TeamStatsDto>(cachedRow.PayloadJson, TeamJsonOpts);
                        if (dto is not null) return dto;
                    }
                }
                catch (Exception ex) when (ex is JsonException or InvalidOperationException or Npgsql.NpgsqlException)
                {
                    LogProviderUnavailable("Neon TeamStatsCache read", ex.Message);
                }
            }

            if (teamId > 0 && teamFetchesUsed < maxTeamFetchesPerSync)
            {
                teamFetchesUsed++;
                using var tDoc = await FetchJsonAsync($"https://v3.football.api-sports.io/fixtures?team={teamId}&last=5&status=FT", headers, ct);
                if (tDoc is not null && tDoc.RootElement.TryGetProperty("response", out var tResp) && tResp.ValueKind == JsonValueKind.Array && tResp.GetArrayLength() > 0)
                {
                    var last5 = new List<RecentGameDto>();
                    var form = new List<string>();
                    int gfSum = 0, gaSum = 0, pts = 0, over25 = 0, btts = 0, cs = 0;

                    foreach (var rItem in tResp.EnumerateArray())
                    {
                        var rFix = rItem.GetProperty("fixture");
                        var rTeams = rItem.GetProperty("teams");
                        var rGoals = rItem.GetProperty("goals");
                        var rHomeId = rTeams.GetProperty("home").GetProperty("id").GetInt32();
                        var isHome = rHomeId == teamId;
                        var oppName = (isHome ? rTeams.GetProperty("away") : rTeams.GetProperty("home")).GetProperty("name").GetString() ?? "Opponent";
                        var hg = rGoals.TryGetProperty("home", out var hEl) && hEl.ValueKind == JsonValueKind.Number ? hEl.GetInt32() : 0;
                        var ag = rGoals.TryGetProperty("away", out var aEl) && aEl.ValueKind == JsonValueKind.Number ? aEl.GetInt32() : 0;
                        var gf = isHome ? hg : ag;
                        var ga = isHome ? ag : hg;
                        var res = gf > ga ? "W" : gf == ga ? "D" : "L";
                        var rDate = rFix.TryGetProperty("date", out var rd) ? rd.GetString() ?? dateStr : dateStr;
                        if (rDate.Length >= 10) rDate = rDate[..10];

                        form.Add(res);
                        pts += res == "W" ? 3 : res == "D" ? 1 : 0;
                        gfSum += gf;
                        gaSum += ga;
                        if (gf + ga >= 3) over25++;
                        if (gf > 0 && ga > 0) btts++;
                        if (ga == 0) cs++;

                        last5.Add(new RecentGameDto(
                            Date: rDate, Opponent: oppName, Venue: isHome ? "H" : "A",
                            Gf: gf, Ga: ga, Score: $"{gf}-{ga}", Result: res
                        ));
                    }

                    var cnt = Math.Max(1, last5.Count);
                    var ppg = Math.Round((double)pts / cnt, 2);
                    var gfAvg = Math.Round((double)gfSum / cnt, 2);
                    var gaAvg = Math.Round((double)gaSum / cnt, 2);
                    var strength = Math.Clamp((int)Math.Round(66 + (ppg / 3.0) * 20 + (gfAvg - gaAvg) * 3.5), 55, 95);

                    var built = new TeamStatsDto(
                        Name: teamName, ShortName: DataCatalog.Abbr(teamName), Color: DataCatalog.GetColor(teamName),
                        Strength: strength, Form: form, PointsPerGame: ppg,
                        GoalsForAvg: gfAvg, GoalsAgainstAvg: gaAvg, XgForAvg: gfAvg, XgAgainstAvg: gaAvg,
                        Over25Pct: (int)Math.Round((double)over25 / cnt * 100),
                        BttsPct: (int)Math.Round((double)btts / cnt * 100),
                        CleanSheetPct: (int)Math.Round((double)cs / cnt * 100),
                        Last5: last5
                    );

                    if (db is not null)
                    {
                        try
                        {
                            var json = JsonSerializer.Serialize(built, TeamJsonOpts);
                            var row = await db.TeamStatsCache.FirstOrDefaultAsync(x => x.Key == cacheKey, ct);
                            if (row is null)
                            {
                                db.TeamStatsCache.Add(new TeamStatsCacheEntity
                                {
                                    Key = cacheKey, Sport = "football", TeamName = teamName,
                                    Season = dateStr[..4], PayloadJson = json, UpdatedAt = DateTimeOffset.UtcNow
                                });
                            }
                            else
                            {
                                row.PayloadJson = json;
                                row.UpdatedAt = DateTimeOffset.UtcNow;
                            }
                            await db.SaveChangesAsync(ct);
                        }
                        catch (Exception ex) when (ex is DbUpdateException or InvalidOperationException or Npgsql.NpgsqlException)
                        {
                            LogProviderUnavailable("Neon TeamStatsCache write", ex.Message);
                        }
                    }

                    return built;
                }
            }

            // Free fallback 1: OpenLigaDB (German Bundesliga — zero key, unlimited)
            var isBundesligaTeam = teamName.Contains("Bayern", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Dortmund", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Leverkusen", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Leipzig", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Frankfurt", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Stuttgart", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Freiburg", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Wolfsburg", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Hoffenheim", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Mainz", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Augsburg", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Werder", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Gladbach", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Union Berlin", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("Heidenheim", StringComparison.OrdinalIgnoreCase)
                || teamName.Contains("St. Pauli", StringComparison.OrdinalIgnoreCase);

            if (isBundesligaTeam)
            {
                using var olDoc = await FetchJsonAsync($"https://api.openligadb.de/getmatchdata/bl1", null, ct);
                if (olDoc is not null && olDoc.RootElement.ValueKind == JsonValueKind.Array)
                {
                    var olGames = olDoc.RootElement.EnumerateArray()
                        .Where(m =>
                        {
                            var fin = m.TryGetProperty("matchIsFinished", out var mf) && mf.GetBoolean();
                            if (!fin) return false;
                            var t1 = m.TryGetProperty("team1", out var e1) && e1.TryGetProperty("teamName", out var n1) ? n1.GetString() ?? "" : "";
                            var t2 = m.TryGetProperty("team2", out var e2) && e2.TryGetProperty("teamName", out var n2) ? n2.GetString() ?? "" : "";
                            return t1.Contains(teamName, StringComparison.OrdinalIgnoreCase) || t2.Contains(teamName, StringComparison.OrdinalIgnoreCase)
                                || teamName.Contains(t1, StringComparison.OrdinalIgnoreCase) && t1.Length > 4
                                || teamName.Contains(t2, StringComparison.OrdinalIgnoreCase) && t2.Length > 4;
                        })
                        .TakeLast(5)
                        .Reverse()
                        .ToList();

                    if (olGames.Count > 0)
                    {
                        var last5 = new List<RecentGameDto>();
                        var form = new List<string>();
                        int gfSum = 0, gaSum = 0, pts = 0, o25 = 0, btts = 0, cs = 0;
                        foreach (var m in olGames)
                        {
                            var t1 = m.GetProperty("team1").GetProperty("teamName").GetString() ?? "";
                            var t2 = m.GetProperty("team2").GetProperty("teamName").GetString() ?? "";
                            var isHome = t1.Contains(teamName, StringComparison.OrdinalIgnoreCase) || (teamName.Contains(t1, StringComparison.OrdinalIgnoreCase) && t1.Length > 4);
                            int g1 = 0, g2 = 0;
                            if (m.TryGetProperty("matchResults", out var resArr) && resArr.ValueKind == JsonValueKind.Array && resArr.GetArrayLength() > 0)
                            {
                                var finalRes = resArr[resArr.GetArrayLength() - 1];
                                g1 = finalRes.TryGetProperty("pointsTeam1", out var p1) ? p1.GetInt32() : 0;
                                g2 = finalRes.TryGetProperty("pointsTeam2", out var p2) ? p2.GetInt32() : 0;
                            }
                            var gf = isHome ? g1 : g2;
                            var ga = isHome ? g2 : g1;
                            var res = gf > ga ? "W" : gf == ga ? "D" : "L";
                            var dtStr = m.TryGetProperty("matchDateTime", out var md) ? (md.GetString() ?? dateStr) : dateStr;
                            if (dtStr.Length >= 10) dtStr = dtStr[..10];
                            form.Add(res);
                            pts += res == "W" ? 3 : res == "D" ? 1 : 0;
                            gfSum += gf; gaSum += ga;
                            if (gf + ga >= 3) o25++;
                            if (gf > 0 && ga > 0) btts++;
                            if (ga == 0) cs++;
                            last5.Add(new RecentGameDto(dtStr, isHome ? t2 : t1, isHome ? "H" : "A", gf, ga, $"{gf}-{ga}", res));
                        }
                        var cnt = Math.Max(1, last5.Count);
                        var ppg = Math.Round((double)pts / cnt, 2);
                        var gfAvg = Math.Round((double)gfSum / cnt, 2);
                        var gaAvg = Math.Round((double)gaSum / cnt, 2);
                        var built = new TeamStatsDto(
                            Name: teamName, ShortName: DataCatalog.Abbr(teamName), Color: DataCatalog.GetColor(teamName),
                            Strength: Math.Clamp((int)Math.Round(66 + (ppg / 3.0) * 20 + (gfAvg - gaAvg) * 3.5), 55, 95),
                            Form: form, PointsPerGame: ppg, GoalsForAvg: gfAvg, GoalsAgainstAvg: gaAvg, XgForAvg: gfAvg, XgAgainstAvg: gaAvg,
                            Over25Pct: (int)Math.Round((double)o25 / cnt * 100), BttsPct: (int)Math.Round((double)btts / cnt * 100), CleanSheetPct: (int)Math.Round((double)cs / cnt * 100),
                            Last5: last5
                        );
                        if (db is not null)
                        {
                            try
                            {
                                var json = JsonSerializer.Serialize(built, TeamJsonOpts);
                                db.TeamStatsCache.Add(new TeamStatsCacheEntity { Key = cacheKey, Sport = "football", TeamName = teamName, Season = dateStr[..4], PayloadJson = json, UpdatedAt = DateTimeOffset.UtcNow });
                                await db.SaveChangesAsync(ct);
                            }
                            catch (Exception ex) when (ex is DbUpdateException or InvalidOperationException or Npgsql.NpgsqlException)
                            {
                                LogProviderUnavailable("Neon OpenLigaDB cache write", ex.Message);
                            }
                        }
                        return built;
                    }
                }
            }

            // Free fallback 2: TheSportsDB (public v1 free key "3")
            if (teamFetchesUsed < maxTeamFetchesPerSync + 6)
            {
                using var sDoc = await FetchJsonAsync($"https://www.thesportsdb.com/api/v1/json/3/searchteams.php?t={Uri.EscapeDataString(teamName)}", null, ct);
                if (sDoc is not null && sDoc.RootElement.TryGetProperty("teams", out var tList) && tList.ValueKind == JsonValueKind.Array && tList.GetArrayLength() > 0)
                {
                    var sdbId = tList[0].TryGetProperty("idTeam", out var idEl) ? idEl.GetString() : null;
                    if (!string.IsNullOrEmpty(sdbId))
                    {
                        using var eDoc = await FetchJsonAsync($"https://www.thesportsdb.com/api/v1/json/3/eventslast.php?id={Uri.EscapeDataString(sdbId)}", null, ct);
                        if (eDoc is not null && eDoc.RootElement.TryGetProperty("results", out var evArr) && evArr.ValueKind == JsonValueKind.Array && evArr.GetArrayLength() > 0)
                        {
                            var last5 = new List<RecentGameDto>();
                            var form = new List<string>();
                            int gfSum = 0, gaSum = 0, pts = 0, o25 = 0, btts = 0, cs = 0;
                            foreach (var ev in evArr.EnumerateArray().Take(5))
                            {
                                var hName = ev.TryGetProperty("strHomeTeam", out var hn) ? hn.GetString() ?? "" : "";
                                var aName = ev.TryGetProperty("strAwayTeam", out var an) ? an.GetString() ?? "" : "";
                                if (!int.TryParse(ev.TryGetProperty("intHomeScore", out var hs) ? hs.GetString() : null, out var hg)) continue;
                                if (!int.TryParse(ev.TryGetProperty("intAwayScore", out var ascore) ? ascore.GetString() : null, out var ag)) continue;
                                var isHome = hName.Contains(teamName, StringComparison.OrdinalIgnoreCase) || teamName.Contains(hName, StringComparison.OrdinalIgnoreCase);
                                var gf = isHome ? hg : ag;
                                var ga = isHome ? ag : hg;
                                var res = gf > ga ? "W" : gf == ga ? "D" : "L";
                                var dtStr = ev.TryGetProperty("dateEvent", out var de) ? de.GetString() ?? dateStr : dateStr;
                                form.Add(res);
                                pts += res == "W" ? 3 : res == "D" ? 1 : 0;
                                gfSum += gf; gaSum += ga;
                                if (gf + ga >= 3) o25++;
                                if (gf > 0 && ga > 0) btts++;
                                if (ga == 0) cs++;
                                last5.Add(new RecentGameDto(dtStr, isHome ? aName : hName, isHome ? "H" : "A", gf, ga, $"{gf}-{ga}", res));
                            }
                            if (last5.Count > 0)
                            {
                                var cnt = last5.Count;
                                var ppg = Math.Round((double)pts / cnt, 2);
                                var gfAvg = Math.Round((double)gfSum / cnt, 2);
                                var gaAvg = Math.Round((double)gaSum / cnt, 2);
                                var built = new TeamStatsDto(
                                    Name: teamName, ShortName: DataCatalog.Abbr(teamName), Color: DataCatalog.GetColor(teamName),
                                    Strength: Math.Clamp((int)Math.Round(66 + (ppg / 3.0) * 20 + (gfAvg - gaAvg) * 3.5), 55, 95),
                                    Form: form, PointsPerGame: ppg, GoalsForAvg: gfAvg, GoalsAgainstAvg: gaAvg, XgForAvg: gfAvg, XgAgainstAvg: gaAvg,
                                    Over25Pct: (int)Math.Round((double)o25 / cnt * 100), BttsPct: (int)Math.Round((double)btts / cnt * 100), CleanSheetPct: (int)Math.Round((double)cs / cnt * 100),
                                    Last5: last5
                                );
                                if (db is not null)
                                {
                                    try
                                    {
                                        var json = JsonSerializer.Serialize(built, TeamJsonOpts);
                                        db.TeamStatsCache.Add(new TeamStatsCacheEntity { Key = cacheKey, Sport = "football", TeamName = teamName, Season = dateStr[..4], PayloadJson = json, UpdatedAt = DateTimeOffset.UtcNow });
                                        await db.SaveChangesAsync(ct);
                                    }
                                    catch (Exception ex) when (ex is DbUpdateException or InvalidOperationException or Npgsql.NpgsqlException)
                                    {
                                        LogProviderUnavailable("Neon TheSportsDB cache write", ex.Message);
                                    }
                                }
                                return built;
                            }
                        }
                    }
                }
            }

            return new TeamStatsDto(
                Name: teamName, ShortName: DataCatalog.Abbr(teamName), Color: DataCatalog.GetColor(teamName),
                Strength: 74, Form: [], PointsPerGame: 1.35,
                GoalsForAvg: 1.35, GoalsAgainstAvg: 1.30, XgForAvg: 1.35, XgAgainstAvg: 1.30,
                Over25Pct: 50, BttsPct: 50, CleanSheetPct: 25,
                Last5: []
            );
        }

        foreach (var item in resp.EnumerateArray())
        {
            var fix = item.GetProperty("fixture");
            var league = item.GetProperty("league");
            var teams = item.GetProperty("teams");
            var id = fix.GetProperty("id").GetInt32();
            var homeId = teams.GetProperty("home").TryGetProperty("id", out var hid) && hid.ValueKind == JsonValueKind.Number ? hid.GetInt32() : 0;
            var awayId = teams.GetProperty("away").TryGetProperty("id", out var aid) && aid.ValueKind == JsonValueKind.Number ? aid.GetInt32() : 0;
            var homeLogo = teams.GetProperty("home").TryGetProperty("logo", out var hlg) ? hlg.GetString() : null;
            var awayLogo = teams.GetProperty("away").TryGetProperty("logo", out var alg) ? alg.GetString() : null;
            var homeName = teams.GetProperty("home").GetProperty("name").GetString() ?? "Home";
            var awayName = teams.GetProperty("away").GetProperty("name").GetString() ?? "Away";
            var country = league.TryGetProperty("country", out var cEl) ? cEl.GetString() ?? "World" : "World";
            var refName = fix.TryGetProperty("referee", out var rEl) && rEl.ValueKind == JsonValueKind.String ? rEl.GetString() : null;
            var venueName = fix.TryGetProperty("venue", out var vObj) && vObj.ValueKind == JsonValueKind.Object && vObj.TryGetProperty("name", out var vn) && !string.IsNullOrWhiteSpace(vn.GetString())
                ? vn.GetString()!
                : $"{homeName} Stadium";
            var stShort = fix.TryGetProperty("status", out var stObj) && stObj.TryGetProperty("short", out var ss) ? ss.GetString() ?? "NS" : "NS";
            var status = stShort is "FT" or "AET" or "PEN" or "AWD" or "WO"
                ? "finished"
                : stShort is "1H" or "2H" or "HT" or "ET" or "BT" or "P" or "LIVE" or "INT"
                    ? "live"
                    : "upcoming";
            string? minute = null;
            if (status == "live")
            {
                if (stShort == "HT") minute = "HT";
                else if (fix.TryGetProperty("status", out var stObj2) && stObj2.TryGetProperty("elapsed", out var elEl) && elEl.ValueKind == JsonValueKind.Number)
                    minute = $"{elEl.GetInt32()}'";
                else minute = "LIVE";
            }
            ScoreDto? score = null;
            if (status != "upcoming" && item.TryGetProperty("goals", out var goals))
            {
                var hg = goals.TryGetProperty("home", out var hEl) && hEl.ValueKind == JsonValueKind.Number ? hEl.GetInt32() : 0;
                var ag = goals.TryGetProperty("away", out var aEl) && aEl.ValueKind == JsonValueKind.Number ? aEl.GetInt32() : 0;
                score = new ScoreDto(hg, ag);
            }
            var rng = new DeterministicRng($"apifb-{id}");
            var opps = new[] { homeName, awayName };

            var leagueName = league.TryGetProperty("name", out var ln) ? ln.GetString() ?? "Football" : "Football";
            var cleanCountry = country.Replace('-', ' ');
            list.Add(new MatchDto(
                Id: $"apifb-{id}", Sport: "football",
                League: leagueName,
                LeagueSlug: $"apifb.{league.GetProperty("id").GetInt32()}",
                Country: cleanCountry, Flag: DataCatalog.GetFlag(country), Tier: DataCatalog.InferTier(leagueName, cleanCountry),
                Date: dateStr, Time: FormatTime(fix.TryGetProperty("date", out var fd) ? fd.GetString() : null),
                Status: status, Minute: minute, Score: score, Venue: venueName,
                Home: (await ResolveRealFootballTeamAsync(homeId, homeName, opps, rng)) with { LogoUrl = homeLogo },
                Away: (await ResolveRealFootballTeamAsync(awayId, awayName, opps, rng)) with { LogoUrl = awayLogo },
                Referee: DataCatalog.BuildFootballRef(refName ?? "Referee TBA", country, 4.5, dateStr, rng, isEstimated: string.IsNullOrEmpty(refName), statsEstimated: true),
                H2h: [],
                Origin: new OriginDto("LIVE", "API-Football v3 (Global)", "Real Last-5 (Neon cached)", !string.IsNullOrEmpty(refName) ? "Referee name LIVE from API-Football" : "Referee TBA")
            ));
        }
        return list;
    }

    private async Task<List<MatchDto>> FetchFootballDataAsync(string dateStr, string apiKey, CancellationToken ct)
    {
        var headers = new Dictionary<string, string> { ["X-Auth-Token"] = apiKey };
        using var doc = await FetchJsonAsync($"https://api.football-data.org/v4/matches?dateFrom={dateStr}&dateTo={dateStr}", headers, ct);
        if (doc is null || !doc.RootElement.TryGetProperty("matches", out var matches) || matches.ValueKind != JsonValueKind.Array)
            return [];

        var list = new List<MatchDto>();
        foreach (var m in matches.EnumerateArray())
        {
            var id = m.GetProperty("id").GetInt32();
            var homeName = m.GetProperty("homeTeam").GetProperty("name").GetString() ?? "Home";
            var awayName = m.GetProperty("awayTeam").GetProperty("name").GetString() ?? "Away";
            var country = m.TryGetProperty("area", out var aEl) && aEl.TryGetProperty("name", out var an) ? an.GetString() ?? "Europe" : "Europe";
            string? refName = null;
            if (m.TryGetProperty("referees", out var rArr) && rArr.GetArrayLength() > 0)
                refName = rArr[0].TryGetProperty("name", out var rn) ? rn.GetString() : null;
            var rng = new DeterministicRng($"fdorg-{id}");
            var opps = new[] { homeName, awayName };

            list.Add(new MatchDto(
                Id: $"fdorg-{id}", Sport: "football",
                League: m.TryGetProperty("competition", out var cmp) && cmp.TryGetProperty("name", out var cn) ? cn.GetString() ?? "Competition" : "Competition",
                LeagueSlug: "fdorg", Country: country, Flag: DataCatalog.GetFlag(country), Tier: "Div 1",
                Date: dateStr, Time: FormatTime(m.TryGetProperty("utcDate", out var ud) ? ud.GetString() : null),
                Status: "upcoming", Minute: null, Score: null, Venue: $"{homeName} Stadium",
                Home: DataCatalog.BuildNeutralFootballTeam(homeName, 76),
                Away: DataCatalog.BuildNeutralFootballTeam(awayName, 75),
                Referee: DataCatalog.BuildFootballRef(refName ?? "Referee TBA", country, 4.4, dateStr, rng, isEstimated: refName is null, statsEstimated: true),
                H2h: [],
                Origin: new OriginDto("LIVE", "Football-Data.org v4", "Pending real Last-5 stats", refName is not null ? "Referee name LIVE from Football-Data.org" : "Referee TBA")
            ));
        }
        return list;
    }
}
