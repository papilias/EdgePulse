using System.Globalization;
using MatchPulse.Api.Models;
using MatchPulse.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace MatchPulse.Api.Controllers;

[ApiController]
[Route("api/referees")]
public sealed class RefereesController(MatchAggregatorService aggregator) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<List<object>>> GetReferees(
        [FromQuery] string? date,
        [FromQuery] string lang = "el",
        CancellationToken ct = default)
    {
        var dateStr = string.IsNullOrWhiteSpace(date)
            ? DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
            : date.Trim();

        if (!DateOnly.TryParseExact(dateStr, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            return BadRequest(new ProblemDetails { Title = "Invalid date", Detail = "Expected yyyy-MM-dd format." });

        var safeLang = string.Equals(lang, "en", StringComparison.OrdinalIgnoreCase) ? "en" : "el";
        var slate = await aggregator.GetSlateAsync(dateStr, false, true, safeLang, null, null, null, ct);
        var list = slate.Items
            .OrderByDescending(x => x.Match.Referee.Strictness)
            .Select(x => (object)new
            {
                matchId = x.Match.Id,
                sport = x.Match.Sport,
                league = x.Match.League,
                flag = x.Match.Flag,
                fixture = $"{x.Match.Home.Name} vs {x.Match.Away.Name}",
                time = x.Match.Time,
                referee = x.Match.Referee,
                refAlert = x.Prediction.RefAlert
            })
            .ToList();

        return Ok(list);
    }
}
