using System.Text.Json;
using MatchPulse.Api.Data;
using MatchPulse.Api.Models;
using MatchPulse.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace MatchPulse.Api.Controllers;

public sealed record StatLineDto(string Label, string Home, string Away);
public sealed record PlayerStatDto(string Name, string Team, string Primary, string Secondary, string Rating);
public sealed record InjuryDto(string Player, string Team, string Reason);
public sealed record LineupPlayerDto(string Name, int Number, string Pos, string? Grid);
public sealed record TeamLineupDto(string Team, string Formation, string? Coach, List<LineupPlayerDto> StartXi);
public sealed record SubstitutionDto(int Minute, string Team, string PlayerOut, string PlayerIn);

public sealed record MatchCenterDto(
    string MatchId,
    string Sport,
    string Source,
    List<StatLineDto> TeamStats,
    List<PlayerStatDto> Players,
    List<InjuryDto> Injuries,
    List<TeamLineupDto>? Lineups = null,
    List<SubstitutionDto>? Substitutions = null
);

public sealed record HitRateSportDto(string Sport, int Total, int Hits, double Pct);
public sealed record CalibrationBucketDto(string Label, int Total, int Hits, double PredictedPct, double ActualPct, double DiffPct);
public sealed record BacktestResultDto(
    int Total,
    int Hits,
    double HitRatePct,
    double FlatProfitUnits,
    double RoiPct,
    double AvgOdd
);

public sealed record HitRateDto(
    int TotalFinished,
    int BestPickHits,
    double BestPickPct,
    int WinnerHits,
    double WinnerPct,
    List<HitRateSportDto> BySport,
    int ClvTracked = 0,
    double AvgClvPct = 0,
    List<CalibrationBucketDto>? Calibration = null
);

[ApiController]
[Route("api")]
public sealed partial class AnalyticsController(
    IHttpClientFactory httpFactory,
    SafeHttpGuard guard,
    IConfiguration config,
    ILogger<AnalyticsController> logger,
    MatchPulseDbContext? db = null) : ControllerBase
{
    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    [LoggerMessage(Level = LogLevel.Information, Message = "MatchCenter fetch issue for {MatchId}: {Msg}")]
    private partial void LogStatsIssue(string matchId, string msg);

    private async Task<JsonDocument?> FetchSafeJsonAsync(string url, Dictionary<string, string>? headers, CancellationToken ct)
    {
        var (ok, uri, _) = await guard.ValidateAsync(url, ct);
        if (!ok || uri is null) return null;
        try
        {
            var client = httpFactory.CreateClient("sports");
            using var req = new HttpRequestMessage(HttpMethod.Get, uri);
            if (headers is not null)
                foreach (var kv in headers) req.Headers.TryAddWithoutValidation(kv.Key, kv.Value);
            using var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!res.IsSuccessStatusCode) return null;
            await using var stream = await res.Content.ReadAsStreamAsync(ct);
            return await JsonDocument.ParseAsync(stream, new JsonDocumentOptions { MaxDepth = 24 }, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            LogStatsIssue(url, ex.Message);
            return null;
        }
    }

    [HttpGet("matches/{matchId}/stats")]
    public async Task<ActionResult<MatchCenterDto>> GetMatchStats(
        string matchId,
        [FromQuery] string sport = "football",
        CancellationToken ct = default)
    {
        var cacheKey = $"mc:{matchId}";
        if (db is not null)
        {
            try
            {
                var row = await db.TeamStatsCache.AsNoTracking().FirstOrDefaultAsync(x => x.Key == cacheKey, ct);
                if (row is not null && (DateTimeOffset.UtcNow - row.UpdatedAt).TotalMinutes < 15)
                {
                    var cached = JsonSerializer.Deserialize<MatchCenterDto>(row.PayloadJson, JsonOpts);
                    if (cached is not null) return Ok(cached);
                }
            }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException or Npgsql.NpgsqlException)
            {
                LogStatsIssue(matchId, ex.Message);
            }
        }

        MatchCenterDto result;
        if (matchId.StartsWith("apifb-", StringComparison.Ordinal))
            result = await FetchApiFootballCenterAsync(matchId, ct);
        else if (matchId.StartsWith("espn-nba-", StringComparison.Ordinal))
            result = await FetchEspnNbaCenterAsync(matchId, ct);
        else if (matchId.StartsWith("el-", StringComparison.Ordinal))
            result = await FetchEuroLeagueCenterAsync(matchId, ct);
        else
            result = new MatchCenterDto(matchId, sport, "No live boxscore provider for this fixture", [], [], []);

        if (db is not null && (result.TeamStats.Count > 0 || result.Players.Count > 0 || result.Injuries.Count > 0 || (result.Lineups?.Count ?? 0) > 0))
        {
            try
            {
                var json = JsonSerializer.Serialize(result, JsonOpts);
                var existing = await db.TeamStatsCache.FirstOrDefaultAsync(x => x.Key == cacheKey, ct);
                if (existing is null)
                {
                    db.TeamStatsCache.Add(new TeamStatsCacheEntity
                    {
                        Key = cacheKey, Sport = result.Sport, TeamName = matchId,
                        Season = DateTime.UtcNow.Year.ToString(System.Globalization.CultureInfo.InvariantCulture),
                        PayloadJson = json, UpdatedAt = DateTimeOffset.UtcNow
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
                LogStatsIssue(matchId, ex.Message);
            }
        }

        // Self-learn real referee averages from finished football boxscores
        if (db is not null && result.Sport == "football" && result.TeamStats.Count > 0)
        {
            await TryRecordRefereeStatsAsync(matchId, result.TeamStats, ct);
        }

        return Ok(result);
    }

    private async Task TryRecordRefereeStatsAsync(string matchId, List<StatLineDto> stats, CancellationToken ct)
    {
        if (db is null) return;
        try
        {
            // Find the referee name for this finished match from daily_slates
            var rows = await db.DailySlates.AsNoTracking().OrderByDescending(x => x.UpdatedAt).Take(14).ToListAsync(ct);
            MatchDto? matched = null;
            foreach (var r in rows)
            {
                if (!r.PayloadJson.Contains(matchId, StringComparison.Ordinal)) continue;
                var slate = JsonSerializer.Deserialize<SlateResponseDto>(r.PayloadJson, JsonOpts);
                matched = slate?.Items?.FirstOrDefault(x => x.Match.Id == matchId)?.Match;
                if (matched is not null) break;
            }
            if (matched is null || matched.Status != "finished") return;
            if (matched.Referee.IsEstimated || matched.Referee.Name.Contains("TBA", StringComparison.OrdinalIgnoreCase)) return;

            static int ParseSum(List<StatLineDto> list, string keyword)
            {
                var line = list.FirstOrDefault(s => s.Label.Contains(keyword, StringComparison.OrdinalIgnoreCase));
                if (line is null) return 0;
                _ = int.TryParse(line.Home, out var h);
                _ = int.TryParse(line.Away, out var a);
                return h + a;
            }

            var yc = ParseSum(stats, "Yellow Cards");
            var rc = ParseSum(stats, "Red Cards");
            var fouls = ParseSum(stats, "Fouls");
            if (yc == 0 && fouls == 0) return;

            var refKey = matched.Referee.Name.Trim();
            var entity = await db.RefereeStats.FirstOrDefaultAsync(x => x.RefereeName == refKey, ct);
            var recorded = entity is not null
                ? JsonSerializer.Deserialize<List<string>>(entity.RecordedMatchIdsJson) ?? []
                : [];
            if (recorded.Contains(matchId, StringComparer.Ordinal)) return;

            recorded.Add(matchId);
            if (entity is null)
            {
                db.RefereeStats.Add(new RefereeStatsEntity
                {
                    RefereeName = refKey,
                    Sport = "football",
                    GamesCount = 1,
                    TotalYellows = yc,
                    TotalReds = rc,
                    TotalFouls = fouls,
                    TotalPenalties = 0,
                    RecordedMatchIdsJson = JsonSerializer.Serialize(recorded),
                    UpdatedAt = DateTimeOffset.UtcNow
                });
            }
            else
            {
                entity.GamesCount += 1;
                entity.TotalYellows += yc;
                entity.TotalReds += rc;
                entity.TotalFouls += fouls;
                entity.RecordedMatchIdsJson = JsonSerializer.Serialize(recorded);
                entity.UpdatedAt = DateTimeOffset.UtcNow;
            }
            await db.SaveChangesAsync(ct);
        }
        catch (Exception ex) when (ex is InvalidOperationException or JsonException or DbUpdateException or Npgsql.NpgsqlException)
        {
            LogStatsIssue($"ref-learn:{matchId}", ex.Message);
        }
    }

    private async Task<MatchCenterDto> FetchApiFootballCenterAsync(string matchId, CancellationToken ct)
    {
        var apiKey = Request.Headers["x-apisports-key"].FirstOrDefault() ?? config["MatchPulse:ApiFootballKey"];
        if (string.IsNullOrWhiteSpace(apiKey))
            return new MatchCenterDto(matchId, "football", "API-Football key not configured", [], [], []);

        var fid = matchId["apifb-".Length..];
        var headers = new Dictionary<string, string> { ["x-apisports-key"] = apiKey };
        var statsTask = FetchSafeJsonAsync($"https://v3.football.api-sports.io/fixtures/statistics?fixture={Uri.EscapeDataString(fid)}", headers, ct);
        var injTask = FetchSafeJsonAsync($"https://v3.football.api-sports.io/injuries?fixture={Uri.EscapeDataString(fid)}", headers, ct);
        var playersTask = FetchSafeJsonAsync($"https://v3.football.api-sports.io/fixtures/players?fixture={Uri.EscapeDataString(fid)}", headers, ct);
        var lineupsTask = FetchSafeJsonAsync($"https://v3.football.api-sports.io/fixtures/lineups?fixture={Uri.EscapeDataString(fid)}", headers, ct);
        var subsTask = FetchSafeJsonAsync($"https://v3.football.api-sports.io/fixtures/events?fixture={Uri.EscapeDataString(fid)}&type=subst", headers, ct);

        await Task.WhenAll(statsTask, injTask, playersTask, lineupsTask, subsTask);
        using var statsDoc = statsTask.Result;
        using var injDoc = injTask.Result;
        using var playersDoc = playersTask.Result;
        using var lineupsDoc = lineupsTask.Result;
        using var subsDoc = subsTask.Result;

        var teamStats = new List<StatLineDto>();
        if (statsDoc is not null && statsDoc.RootElement.TryGetProperty("response", out var sArr) && sArr.ValueKind == JsonValueKind.Array && sArr.GetArrayLength() >= 2)
        {
            var hStats = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var aStats = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var order = new List<string>();

            static void ParseSide(JsonElement teamEl, Dictionary<string, string> target, List<string>? ord)
            {
                if (!teamEl.TryGetProperty("statistics", out var list) || list.ValueKind != JsonValueKind.Array) return;
                foreach (var st in list.EnumerateArray())
                {
                    var type = st.TryGetProperty("type", out var t) ? t.GetString() ?? "" : "";
                    if (string.IsNullOrEmpty(type)) continue;
                    var val = st.TryGetProperty("value", out var v) ? v.ValueKind switch
                    {
                        JsonValueKind.Number => v.ToString(),
                        JsonValueKind.String => v.GetString() ?? "0",
                        _ => "0"
                    } : "0";
                    target[type] = val;
                    if (ord is not null && !ord.Contains(type)) ord.Add(type);
                }
            }

            ParseSide(sArr[0], hStats, order);
            ParseSide(sArr[1], aStats, null);

            var anyNonZero = false;
            foreach (var key in order)
            {
                var hv = hStats.GetValueOrDefault(key, "—");
                var av = aStats.GetValueOrDefault(key, "—");
                if ((hv != "—" && hv != "0" && hv != "0%") || (av != "—" && av != "0" && av != "0%"))
                    anyNonZero = true;
                teamStats.Add(new StatLineDto(key, hv, av));
            }
            if (!anyNonZero)
                teamStats.Clear();
        }

        var injuries = new List<InjuryDto>();
        if (injDoc is not null && injDoc.RootElement.TryGetProperty("response", out var iArr) && iArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in iArr.EnumerateArray().Take(20))
            {
                var pName = item.TryGetProperty("player", out var pl) && pl.TryGetProperty("name", out var pn) ? pn.GetString() ?? "" : "";
                var reason = item.TryGetProperty("player", out var pl2) && pl2.TryGetProperty("reason", out var pr) ? pr.GetString() ?? "Out" : "Out";
                var tName = item.TryGetProperty("team", out var tm) && tm.TryGetProperty("name", out var tn) ? tn.GetString() ?? "" : "";
                if (!string.IsNullOrEmpty(pName))
                    injuries.Add(new InjuryDto(pName, tName, reason));
            }
        }

        var players = new List<PlayerStatDto>();
        if (playersDoc is not null && playersDoc.RootElement.TryGetProperty("response", out var pArr) && pArr.ValueKind == JsonValueKind.Array)
        {
            var temp = new List<(double Rating, PlayerStatDto Dto)>();
            foreach (var teamEntry in pArr.EnumerateArray())
            {
                var tName = teamEntry.TryGetProperty("team", out var tm) && tm.TryGetProperty("name", out var tn) ? tn.GetString() ?? "" : "";
                if (!teamEntry.TryGetProperty("players", out var pList) || pList.ValueKind != JsonValueKind.Array) continue;
                foreach (var pe in pList.EnumerateArray())
                {
                    var name = pe.TryGetProperty("player", out var pl) && pl.TryGetProperty("name", out var pn) ? pn.GetString() ?? "" : "";
                    if (!pe.TryGetProperty("statistics", out var stArr) || stArr.GetArrayLength() == 0) continue;
                    var s = stArr[0];
                    var ratingStr = s.TryGetProperty("games", out var gm) && gm.TryGetProperty("rating", out var rt) && rt.ValueKind == JsonValueKind.String ? rt.GetString() ?? "—" : "—";
                    _ = double.TryParse(ratingStr, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var rNum);
                    var goals = s.TryGetProperty("goals", out var g) && g.TryGetProperty("total", out var gt) && gt.ValueKind == JsonValueKind.Number ? gt.GetInt32() : 0;
                    var assists = s.TryGetProperty("goals", out var g2) && g2.TryGetProperty("assists", out var ga) && ga.ValueKind == JsonValueKind.Number ? ga.GetInt32() : 0;
                    var yc = s.TryGetProperty("cards", out var c) && c.TryGetProperty("yellow", out var cy) && cy.ValueKind == JsonValueKind.Number ? cy.GetInt32() : 0;
                    var rc = s.TryGetProperty("cards", out var c2) && c2.TryGetProperty("red", out var cr) && cr.ValueKind == JsonValueKind.Number ? cr.GetInt32() : 0;
                    var shots = s.TryGetProperty("shots", out var sh) && sh.TryGetProperty("total", out var sht) && sht.ValueKind == JsonValueKind.Number ? sht.GetInt32() : 0;
                    temp.Add((rNum, new PlayerStatDto(name, tName, $"{goals}G / {assists}A", $"{shots} SH • {yc}Y/{rc}R", ratingStr)));
                }
            }
            players = temp.OrderByDescending(x => x.Rating).Take(14).Select(x => x.Dto).ToList();
        }

        var lineups = new List<TeamLineupDto>();
        if (lineupsDoc is not null && lineupsDoc.RootElement.TryGetProperty("response", out var lArr) && lArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var teamEntry in lArr.EnumerateArray().Take(2))
            {
                var tName = teamEntry.TryGetProperty("team", out var tm) && tm.TryGetProperty("name", out var tn) ? tn.GetString() ?? "" : "";
                var formation = teamEntry.TryGetProperty("formation", out var fm) && fm.ValueKind == JsonValueKind.String ? fm.GetString() ?? "" : "";
                var coach = teamEntry.TryGetProperty("coach", out var ch) && ch.ValueKind == JsonValueKind.Object && ch.TryGetProperty("name", out var cn) ? cn.GetString() : null;
                var startXi = new List<LineupPlayerDto>();
                if (teamEntry.TryGetProperty("startXI", out var xiArr) && xiArr.ValueKind == JsonValueKind.Array)
                {
                    foreach (var xi in xiArr.EnumerateArray())
                    {
                        if (!xi.TryGetProperty("player", out var pl)) continue;
                        var pName = pl.TryGetProperty("name", out var pn) ? pn.GetString() ?? "" : "";
                        var num = pl.TryGetProperty("number", out var nb) && nb.ValueKind == JsonValueKind.Number ? nb.GetInt32() : 0;
                        var pos = pl.TryGetProperty("pos", out var ps) && ps.ValueKind == JsonValueKind.String ? ps.GetString() ?? "" : "";
                        var grid = pl.TryGetProperty("grid", out var gd) && gd.ValueKind == JsonValueKind.String ? gd.GetString() : null;
                        if (!string.IsNullOrEmpty(pName))
                            startXi.Add(new LineupPlayerDto(pName, num, pos, grid));
                    }
                }
                if (startXi.Count > 0)
                    lineups.Add(new TeamLineupDto(tName, formation, coach, startXi));
            }
        }

        var substitutions = new List<SubstitutionDto>();
        if (subsDoc is not null && subsDoc.RootElement.TryGetProperty("response", out var subArr) && subArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var ev in subArr.EnumerateArray())
            {
                var min = ev.TryGetProperty("time", out var tm) && tm.TryGetProperty("elapsed", out var el) && el.ValueKind == JsonValueKind.Number ? el.GetInt32() : 0;
                var teamName = ev.TryGetProperty("team", out var tObj) && tObj.TryGetProperty("name", out var tnm) ? tnm.GetString() ?? "" : "";
                var pOut = ev.TryGetProperty("player", out var po) && po.TryGetProperty("name", out var pon) ? pon.GetString() ?? "" : "";
                var pIn = ev.TryGetProperty("assist", out var pi) && pi.ValueKind == JsonValueKind.Object && pi.TryGetProperty("name", out var pin) ? pin.GetString() ?? "" : "";
                if (!string.IsNullOrEmpty(pOut) && !string.IsNullOrEmpty(pIn))
                    substitutions.Add(new SubstitutionDto(min, teamName, pOut, pIn));
            }
        }

        return new MatchCenterDto(
            matchId,
            "football",
            teamStats.Count > 0 || lineups.Count > 0 ? "API-Football v3 (Real Boxscore, Lineups & Injuries)" : "No live statistics feed for this fixture yet",
            teamStats,
            players,
            injuries,
            lineups,
            substitutions
        );
    }

    private async Task<MatchCenterDto> FetchEspnNbaCenterAsync(string matchId, CancellationToken ct)
    {
        var eid = matchId["espn-nba-".Length..];
        using var doc = await FetchSafeJsonAsync($"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={Uri.EscapeDataString(eid)}", null, ct);
        if (doc is null) return new MatchCenterDto(matchId, "nba", "ESPN NBA unavailable", [], [], []);

        var teamStats = new List<StatLineDto>();
        var players = new List<PlayerStatDto>();
        if (doc.RootElement.TryGetProperty("boxscore", out var box))
        {
            if (box.TryGetProperty("teams", out var tArr) && tArr.ValueKind == JsonValueKind.Array && tArr.GetArrayLength() >= 2)
            {
                var hMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                var aMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                var order = new List<string>();
                static void ParseTeam(JsonElement el, Dictionary<string, string> map, List<string>? ord)
                {
                    if (!el.TryGetProperty("statistics", out var stats) || stats.ValueKind != JsonValueKind.Array) return;
                    foreach (var s in stats.EnumerateArray())
                    {
                        var lbl = s.TryGetProperty("label", out var l) ? l.GetString() ?? "" : "";
                        var val = s.TryGetProperty("displayValue", out var dv) ? dv.GetString() ?? "—" : "—";
                        if (string.IsNullOrEmpty(lbl)) continue;
                        map[lbl] = val;
                        if (ord is not null && !ord.Contains(lbl)) ord.Add(lbl);
                    }
                }
                ParseTeam(tArr[0], hMap, order);
                ParseTeam(tArr[1], aMap, null);
                foreach (var k in order)
                    teamStats.Add(new StatLineDto(k, hMap.GetValueOrDefault(k, "—"), aMap.GetValueOrDefault(k, "—")));
            }

            if (box.TryGetProperty("players", out var pGroups) && pGroups.ValueKind == JsonValueKind.Array)
            {
                var temp = new List<(int Pts, PlayerStatDto Dto)>();
                foreach (var grp in pGroups.EnumerateArray())
                {
                    var tName = grp.TryGetProperty("team", out var tm) && tm.TryGetProperty("displayName", out var dn) ? dn.GetString() ?? "" : "";
                    if (!grp.TryGetProperty("statistics", out var stArr) || stArr.GetArrayLength() == 0) continue;
                    var athletes = stArr[0].TryGetProperty("athletes", out var ath) ? ath : default;
                    if (athletes.ValueKind != JsonValueKind.Array) continue;
                    foreach (var a in athletes.EnumerateArray())
                    {
                        var name = a.TryGetProperty("athlete", out var ao) && ao.TryGetProperty("displayName", out var dn2) ? dn2.GetString() ?? "" : "";
                        if (!a.TryGetProperty("stats", out var stats) || stats.ValueKind != JsonValueKind.Array || stats.GetArrayLength() < 14) continue;
                        var ptsStr = stats[13].GetString() ?? "0";
                        _ = int.TryParse(ptsStr, out var pts);
                        var reb = stats[6].GetString() ?? "0";
                        var ast = stats[7].GetString() ?? "0";
                        temp.Add((pts, new PlayerStatDto(name, tName, $"{ptsStr} PTS", $"{reb} REB • {ast} AST", ptsStr)));
                    }
                }
                players = temp.OrderByDescending(x => x.Pts).Take(14).Select(x => x.Dto).ToList();
            }
        }

        return new MatchCenterDto(matchId, "nba", "ESPN NBA (Official Live Boxscore)", teamStats, players, []);
    }

    private async Task<MatchCenterDto> FetchEuroLeagueCenterAsync(string matchId, CancellationToken ct)
    {
        var parts = matchId.Split('-');
        if (parts.Length < 3) return new MatchCenterDto(matchId, "euroleague", "Invalid EuroLeague ID", [], [], []);
        var season = parts[1];
        var code = parts[2];
        using var doc = await FetchSafeJsonAsync($"https://live.euroleague.net/api/Boxscore?gamecode={Uri.EscapeDataString(code)}&seasoncode={Uri.EscapeDataString(season)}", null, ct);
        if (doc is null || !doc.RootElement.TryGetProperty("Stats", out var sArr) || sArr.ValueKind != JsonValueKind.Array)
            return new MatchCenterDto(matchId, "euroleague", "Boxscore available once game tips off", [], [], []);

        var players = new List<(int Pir, PlayerStatDto Dto)>();
        foreach (var teamBlock in sArr.EnumerateArray())
        {
            var tName = teamBlock.TryGetProperty("Team", out var tn) ? tn.GetString() ?? "" : "";
            if (!teamBlock.TryGetProperty("PlayersStats", out var pArr) || pArr.ValueKind != JsonValueKind.Array) continue;
            foreach (var p in pArr.EnumerateArray())
            {
                var name = p.TryGetProperty("Player", out var pn) ? pn.GetString() ?? "" : "";
                if (string.IsNullOrWhiteSpace(name)) continue;
                var pts = p.TryGetProperty("Points", out var pt) && pt.ValueKind == JsonValueKind.Number ? pt.GetInt32() : 0;
                var reb = p.TryGetProperty("TotalRebounds", out var rb) && rb.ValueKind == JsonValueKind.Number ? rb.GetInt32() : 0;
                var ast = p.TryGetProperty("Assistances", out var asst) && asst.ValueKind == JsonValueKind.Number ? asst.GetInt32() : 0;
                var pir = p.TryGetProperty("Valuation", out var val) && val.ValueKind == JsonValueKind.Number ? val.GetInt32() : 0;
                players.Add((pir, new PlayerStatDto(name, tName, $"{pts} PTS", $"{reb} REB • {ast} AST", $"PIR {pir}")));
            }
        }

        return new MatchCenterDto(
            matchId, "euroleague", "EuroLeague Official Boxscore",
            [], players.OrderByDescending(x => x.Pir).Take(14).Select(x => x.Dto).ToList(), []
        );
    }

    [HttpGet("analytics/hitrate")]
    public async Task<ActionResult<HitRateDto>> GetHitRate(CancellationToken ct = default)
    {
        if (db is null) return Ok(new HitRateDto(0, 0, 0, 0, 0, []));

        try
        {
            var rows = await db.DailySlates.AsNoTracking().OrderByDescending(x => x.UpdatedAt).Take(40).ToListAsync(ct);
            var seen = new HashSet<string>(StringComparer.Ordinal);
            var bySport = new Dictionary<string, (int Total, int Hits)>(StringComparer.OrdinalIgnoreCase);
            var buckets = new[]
            {
                (Label: "<55%", Min: 0, Max: 54, Total: 0, Hits: 0, PredSum: 0.0),
                (Label: "55–64%", Min: 55, Max: 64, Total: 0, Hits: 0, PredSum: 0.0),
                (Label: "65–74%", Min: 65, Max: 74, Total: 0, Hits: 0, PredSum: 0.0),
                (Label: "75%+", Min: 75, Max: 100, Total: 0, Hits: 0, PredSum: 0.0)
            };
            int total = 0, bestHits = 0, winHits = 0;

            foreach (var r in rows)
            {
                var slate = JsonSerializer.Deserialize<SlateResponseDto>(r.PayloadJson, JsonOpts);
                if (slate?.Items is null) continue;
                foreach (var it in slate.Items)
                {
                    if (it.Match.Status != "finished" || it.Match.Score is null) continue;
                    if (!seen.Add(it.Match.Id)) continue;

                    var hg = it.Match.Score.Home;
                    var ag = it.Match.Score.Away;
                    var actualWinner = hg > ag ? "1" : hg == ag ? "X" : "2";
                    var predWinner = it.Prediction.HomeProb >= it.Prediction.AwayProb && it.Prediction.HomeProb >= it.Prediction.DrawProb ? "1"
                        : it.Prediction.DrawProb >= it.Prediction.AwayProb ? "X" : "2";

                    total++;
                    var won = actualWinner == predWinner;
                    if (won) winHits++;

                    var lbl = it.Prediction.BestPick.ShortLabel.ToUpperInvariant();
                    var bestWon = lbl.StartsWith("1X", StringComparison.Ordinal) ? (hg >= ag)
                        : lbl.StartsWith("X2", StringComparison.Ordinal) ? (ag >= hg)
                        : lbl.StartsWith('1') || lbl.StartsWith($"ML {it.Match.Home.ShortName.ToUpperInvariant()}", StringComparison.Ordinal) ? (hg > ag)
                        : lbl.StartsWith('2') || lbl.StartsWith($"ML {it.Match.Away.ShortName.ToUpperInvariant()}", StringComparison.Ordinal) ? (ag > hg)
                        : lbl.Contains("OVER 1.5", StringComparison.Ordinal) ? (hg + ag >= 2)
                        : lbl.Contains("OVER 2.5", StringComparison.Ordinal) ? (hg + ag >= 3)
                        : lbl.Contains("UNDER 2.5", StringComparison.Ordinal) ? (hg + ag <= 2)
                        : lbl.Contains("U 3.5", StringComparison.Ordinal) || lbl.Contains("UNDER 3.5", StringComparison.Ordinal) ? (hg + ag <= 3)
                        : lbl.Contains("2-3", StringComparison.Ordinal) ? (hg + ag is >= 2 and <= 3)
                        : lbl.Contains("GG", StringComparison.Ordinal) ? (hg > 0 && ag > 0)
                        : won;
                    if (bestWon) bestHits++;

                    var conf = it.Prediction.BestPick.Confidence;
                    for (var bi = 0; bi < buckets.Length; bi++)
                    {
                        if (conf >= buckets[bi].Min && conf <= buckets[bi].Max)
                        {
                            buckets[bi].Total++;
                            if (bestWon) buckets[bi].Hits++;
                            buckets[bi].PredSum += conf;
                            break;
                        }
                    }

                    var cur = bySport.GetValueOrDefault(it.Match.Sport);
                    bySport[it.Match.Sport] = (cur.Total + 1, cur.Hits + (bestWon ? 1 : 0));
                }
            }

            var clvTracked = 0;
            double clvSum = 0;
            var allSnaps = await db.OddsSnapshots.AsNoTracking().OrderBy(x => x.CapturedAt).ToListAsync(ct);
            foreach (var grp in allSnaps.GroupBy(x => x.MatchId, StringComparer.Ordinal))
            {
                var first = grp.First();
                var last = grp.Last();
                if (grp.Count() >= 2 && first.HomeOdd is > 1.01 && last.HomeOdd is > 1.01)
                {
                    clvSum += ((first.HomeOdd.Value / last.HomeOdd.Value) - 1.0) * 100.0;
                    clvTracked++;
                }
            }
            var avgClv = clvTracked > 0 ? Math.Round(clvSum / clvTracked, 2) : 0;

            var list = bySport.Select(kv => new HitRateSportDto(kv.Key, kv.Value.Total, kv.Value.Hits, kv.Value.Total > 0 ? Math.Round((double)kv.Value.Hits / kv.Value.Total * 100, 1) : 0)).ToList();
            var calList = buckets.Where(b => b.Total > 0).Select(b =>
            {
                var predAvg = Math.Round(b.PredSum / b.Total, 1);
                var actAvg = Math.Round((double)b.Hits / b.Total * 100.0, 1);
                return new CalibrationBucketDto(b.Label, b.Total, b.Hits, predAvg, actAvg, Math.Round(actAvg - predAvg, 1));
            }).ToList();
            return Ok(new HitRateDto(
                total, bestHits, total > 0 ? Math.Round((double)bestHits / total * 100, 1) : 0,
                winHits, total > 0 ? Math.Round((double)winHits / total * 100, 1) : 0, list,
                clvTracked, avgClv, calList
            ));
        }
        catch (Exception ex) when (ex is InvalidOperationException or JsonException or Npgsql.NpgsqlException)
        {
            LogStatsIssue("hitrate", ex.Message);
            return Ok(new HitRateDto(0, 0, 0, 0, 0, []));
        }
    }

    [HttpGet("analytics/backtest")]
    public async Task<ActionResult<BacktestResultDto>> RunBacktest(
        [FromQuery] double minEv = 0,
        [FromQuery] int minConf = 0,
        [FromQuery] string sport = "all",
        [FromQuery] bool div1Only = false,
        CancellationToken ct = default)
    {
        if (db is null) return Ok(new BacktestResultDto(0, 0, 0, 0, 0, 0));

        try
        {
            var rows = await db.DailySlates.AsNoTracking().OrderByDescending(x => x.UpdatedAt).Take(60).ToListAsync(ct);
            var seen = new HashSet<string>(StringComparer.Ordinal);
            int total = 0, hits = 0;
            double profit = 0, oddSum = 0;

            foreach (var r in rows)
            {
                var slate = JsonSerializer.Deserialize<SlateResponseDto>(r.PayloadJson, JsonOpts);
                if (slate?.Items is null) continue;
                foreach (var it in slate.Items)
                {
                    if (it.Match.Status != "finished" || it.Match.Score is null) continue;
                    if (!seen.Add(it.Match.Id)) continue;
                    if (!string.Equals(sport, "all", StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(it.Match.Sport, sport, StringComparison.OrdinalIgnoreCase)) continue;
                    if (div1Only && it.Match.Tier is not ("Div 1" or "UCL" or "UEL" or "UECL" or "NBA" or "EL")) continue;
                    if (it.Prediction.BestPick.Confidence < minConf) continue;
                    if (minEv > 0 && (it.MarketOdds?.BestValuePct ?? -999) < minEv) continue;

                    var hg = it.Match.Score.Home;
                    var ag = it.Match.Score.Away;
                    var lbl = it.Prediction.BestPick.ShortLabel.ToUpperInvariant();
                    var won = lbl.StartsWith("1X", StringComparison.Ordinal) ? (hg >= ag)
                        : lbl.StartsWith("X2", StringComparison.Ordinal) ? (ag >= hg)
                        : lbl.StartsWith('1') || lbl.StartsWith($"ML {it.Match.Home.ShortName.ToUpperInvariant()}", StringComparison.Ordinal) ? (hg > ag)
                        : lbl.StartsWith('2') || lbl.StartsWith($"ML {it.Match.Away.ShortName.ToUpperInvariant()}", StringComparison.Ordinal) ? (ag > hg)
                        : lbl.Contains("OVER 1.5", StringComparison.Ordinal) ? (hg + ag >= 2)
                        : lbl.Contains("OVER 2.5", StringComparison.Ordinal) ? (hg + ag >= 3)
                        : lbl.Contains("UNDER 2.5", StringComparison.Ordinal) ? (hg + ag <= 2)
                        : lbl.Contains("U 3.5", StringComparison.Ordinal) || lbl.Contains("UNDER 3.5", StringComparison.Ordinal) ? (hg + ag <= 3)
                        : lbl.Contains("2-3", StringComparison.Ordinal) ? (hg + ag is >= 2 and <= 3)
                        : lbl.Contains("GG", StringComparison.Ordinal) ? (hg > 0 && ag > 0)
                        : false;

                    var odd = it.Prediction.BestPick.FairOdd;
                    if (odd <= 1.01) odd = 1.5;
                    total++;
                    oddSum += odd;
                    if (won)
                    {
                        hits++;
                        profit += odd - 1.0;
                    }
                    else
                    {
                        profit -= 1.0;
                    }
                }
            }

            return Ok(new BacktestResultDto(
                Total: total,
                Hits: hits,
                HitRatePct: total > 0 ? Math.Round((double)hits / total * 100, 1) : 0,
                FlatProfitUnits: Math.Round(profit, 2),
                RoiPct: total > 0 ? Math.Round((profit / total) * 100, 1) : 0,
                AvgOdd: total > 0 ? Math.Round(oddSum / total, 2) : 0
            ));
        }
        catch (Exception ex) when (ex is InvalidOperationException or JsonException or Npgsql.NpgsqlException)
        {
            LogStatsIssue("backtest", ex.Message);
            return Ok(new BacktestResultDto(0, 0, 0, 0, 0, 0));
        }
    }
}
