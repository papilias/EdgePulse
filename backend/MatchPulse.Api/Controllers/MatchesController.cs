using System.Globalization;
using System.Text.RegularExpressions;
using MatchPulse.Api.Models;
using MatchPulse.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace MatchPulse.Api.Controllers;

[ApiController]
[Route("api/matches")]
public sealed partial class MatchesController(
    MatchAggregatorService aggregator,
    PredictionEngine predictor,
    AiAnalysisService aiAnalyst) : ControllerBase
{
    [GeneratedRegex(@"^[a-zA-Z0-9._-]{1,96}$")]
    private static partial Regex SafeIdRegex();

    [GeneratedRegex(@"^[EU]\d{4}$")]
    private static partial Regex SeasonRegex();

    [HttpGet]
    public async Task<ActionResult<SlateResponseDto>> GetMatches(
        [FromQuery] string? date,
        [FromQuery] bool live = false,
        [FromQuery] bool fallback = true,
        [FromQuery] string lang = "el",
        CancellationToken ct = default)
    {
        var dateStr = string.IsNullOrWhiteSpace(date)
            ? DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
            : date.Trim();

        if (!DateOnly.TryParseExact(dateStr, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            return BadRequest(new ProblemDetails { Title = "Invalid date", Detail = "Expected yyyy-MM-dd format." });

        var safeLang = string.Equals(lang, "en", StringComparison.OrdinalIgnoreCase) ? "en" : "el";

        // Optional keys accepted via headers only (never query string to avoid access log leaks)
        var apiFbKey = Request.Headers["x-apisports-key"].FirstOrDefault();
        var fdKey = Request.Headers["X-Auth-Token"].FirstOrDefault();
        var season = Request.Headers["X-EuroLeague-Season"].FirstOrDefault();
        if (!string.IsNullOrEmpty(season) && !SeasonRegex().IsMatch(season))
            return BadRequest(new ProblemDetails { Title = "Invalid EuroLeague season", Detail = "Expected format like E2026." });

        var result = await aggregator.GetSlateAsync(dateStr, live, fallback, safeLang, apiFbKey, fdKey, season, ct);
        return Ok(result);
    }

    [HttpPost("{matchId}/simulate")]
    public async Task<ActionResult<PredictionDto>> Simulate(
        string matchId,
        [FromQuery] string? date,
        [FromBody] SimulateRequestDto request,
        CancellationToken ct = default)
    {
        if (!SafeIdRegex().IsMatch(matchId))
            return BadRequest(new ProblemDetails { Title = "Invalid matchId" });

        var dateStr = string.IsNullOrWhiteSpace(date)
            ? DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
            : date.Trim();

        if (!DateOnly.TryParseExact(dateStr, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            return BadRequest(new ProblemDetails { Title = "Invalid date" });

        var slate = await aggregator.GetSlateAsync(dateStr, true, false, request.Lang, null, null, null, ct);
        var item = slate.Items.FirstOrDefault(x => string.Equals(x.Match.Id, matchId, StringComparison.Ordinal));
        if (item is null)
        {
            var demoSlate = await aggregator.GetSlateAsync(dateStr, false, true, request.Lang, null, null, null, ct);
            item = demoSlate.Items.FirstOrDefault(x => string.Equals(x.Match.Id, matchId, StringComparison.Ordinal));
        }
        if (item is null)
            return NotFound(new ProblemDetails { Title = "Match not found" });

        var pred = predictor.Compute(item.Match, request.FormWeight, request.HomeAdv, request.RefWeight, request.Lang);
        return Ok(pred);
    }

    [HttpPost("{matchId}/ai-analysis")]
    public async Task<ActionResult<AiAnalysisDto>> AnalyzeMatch(
        string matchId,
        [FromQuery] string? date,
        [FromQuery] string lang = "el",
        [FromQuery] bool refresh = false,
        CancellationToken ct = default)
    {
        if (!SafeIdRegex().IsMatch(matchId))
            return BadRequest(new ProblemDetails { Title = "Invalid matchId" });

        var dateStr = string.IsNullOrWhiteSpace(date)
            ? DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
            : date.Trim();

        if (!DateOnly.TryParseExact(dateStr, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            return BadRequest(new ProblemDetails { Title = "Invalid date" });

        var safeLang = string.Equals(lang, "en", StringComparison.OrdinalIgnoreCase) ? "en" : "el";
        var slate = await aggregator.GetSlateAsync(dateStr, true, false, safeLang, null, null, null, ct);
        var item = slate.Items.FirstOrDefault(x => string.Equals(x.Match.Id, matchId, StringComparison.Ordinal));
        if (item is null)
            return NotFound(new ProblemDetails { Title = "Match not found" });

        var analysis = await aiAnalyst.AnalyzeAsync(item, safeLang, refresh, ct);
        return Ok(analysis);
    }
}
