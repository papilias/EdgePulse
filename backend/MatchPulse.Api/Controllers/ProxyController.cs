using MatchPulse.Api.Models;
using MatchPulse.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace MatchPulse.Api.Controllers;

[ApiController]
[Route("api")]
public sealed class ProxyController(
    SafeHttpGuard guard,
    IHttpClientFactory httpFactory,
    IConfiguration config) : ControllerBase
{
    [HttpGet("health")]
    public ActionResult<object> Health() =>
        Ok(new { ok = true, runtime = "dotnet-10", security = "hardened" });

    [HttpGet("providers")]
    public ActionResult<ProviderStatusDto> Providers() =>
        Ok(new ProviderStatusDto(
            EspnEnabled: true,
            EuroLeagueEnabled: true,
            ApiFootballConfigured: !string.IsNullOrWhiteSpace(config["MatchPulse:ApiFootballKey"]),
            FootballDataConfigured: !string.IsNullOrWhiteSpace(config["MatchPulse:FootballDataKey"]),
            EuroLeagueSeason: config["MatchPulse:EuroLeagueSeason"] ?? "E2026"
        ));

    [HttpGet("proxy")]
    [EnableRateLimiting("proxy")]
    public async Task<IActionResult> Proxy([FromQuery] string? url, CancellationToken ct)
    {
        var (ok, uri, error) = await guard.ValidateAsync(url, ct);
        if (!ok || uri is null)
            return StatusCode(StatusCodes.Status403Forbidden, new ProblemDetails { Title = "Blocked URL", Detail = error });

        var client = httpFactory.CreateClient("sports");
        using var req = new HttpRequestMessage(HttpMethod.Get, uri);

        if (Request.Headers.TryGetValue("x-apisports-key", out var afKey))
            req.Headers.TryAddWithoutValidation("x-apisports-key", afKey.ToString());
        if (Request.Headers.TryGetValue("X-Auth-Token", out var fdKey))
            req.Headers.TryAddWithoutValidation("X-Auth-Token", fdKey.ToString());

        using var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
        var maxBytes = config.GetValue("MatchPulse:MaxProxyBytes", 5 * 1024 * 1024);

        await using var stream = await res.Content.ReadAsStreamAsync(ct);
        using var ms = new MemoryStream();
        var buffer = new byte[16384];
        int read;
        while ((read = await stream.ReadAsync(buffer, ct)) > 0)
        {
            if (ms.Length + read > maxBytes)
                return StatusCode(StatusCodes.Status502BadGateway, new ProblemDetails { Title = "Upstream payload exceeded limit" });
            await ms.WriteAsync(buffer.AsMemory(0, read), ct);
        }

        return new FileContentResult(ms.ToArray(), "application/json; charset=utf-8");
    }
}
