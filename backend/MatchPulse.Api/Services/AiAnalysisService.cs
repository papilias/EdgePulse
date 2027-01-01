using System.Text;
using System.Text.Json;
using MatchPulse.Api.Data;
using MatchPulse.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace MatchPulse.Api.Services;

public sealed class AiAnalysisService(
    IHttpClientFactory httpFactory,
    SafeHttpGuard guard,
    IConfiguration config,
    MatchPulseDbContext? db = null)
{
    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public async Task<AiAnalysisDto> AnalyzeAsync(
        MatchWithPredictionDto item,
        string lang,
        bool forceRefresh,
        CancellationToken ct)
    {
        var isEl = !string.Equals(lang, "en", StringComparison.OrdinalIgnoreCase);
        var matchId = item.Match.Id;
        var normLang = isEl ? "el" : "en";

        // 1. Check Neon cache first (4h TTL)
        if (!forceRefresh && db is not null)
        {
            try
            {
                var cached = await db.AiAnalyses.AsNoTracking()
                    .FirstOrDefaultAsync(x => x.MatchId == matchId && x.Lang == normLang, ct);
                if (cached is not null && (DateTimeOffset.UtcNow - cached.UpdatedAt).TotalHours < 4)
                {
                    var dto = JsonSerializer.Deserialize<AiAnalysisDto>(cached.PayloadJson, JsonOpts);
                    if (dto is not null) return dto with { Cached = true };
                }
            }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException or Npgsql.NpgsqlException)
            {
                // Ignore cache read error and recompute
            }
        }

        // 2. Fetch real injuries/absences for API-Football fixtures
        var injuries = await FetchInjuriesAsync(matchId, ct);

        // 3. Try Gemini Flash if API key is configured
        var geminiKey = config["MatchPulse:GeminiApiKey"] ?? Environment.GetEnvironmentVariable("GEMINI_API_KEY");
        AiAnalysisDto? result = null;
        if (!string.IsNullOrWhiteSpace(geminiKey))
        {
            result = await CallGeminiAsync(item, injuries, geminiKey, isEl, ct);
        }

        // 4. Deterministic rule-based analyst fallback (uses real stats, injuries, EV, Sharp edge, dropping odds)
        result ??= BuildRuleBasedAnalysis(item, injuries, isEl);

        // 5. Persist in Neon ai_analyses cache
        if (db is not null)
        {
            try
            {
                var json = JsonSerializer.Serialize(result, JsonOpts);
                var existing = await db.AiAnalyses.FirstOrDefaultAsync(x => x.MatchId == matchId && x.Lang == normLang, ct);
                if (existing is null)
                {
                    db.AiAnalyses.Add(new AiAnalysisEntity
                    {
                        MatchId = matchId,
                        Lang = normLang,
                        Mode = result.Mode,
                        PayloadJson = json,
                        UpdatedAt = DateTimeOffset.UtcNow
                    });
                }
                else
                {
                    existing.Mode = result.Mode;
                    existing.PayloadJson = json;
                    existing.UpdatedAt = DateTimeOffset.UtcNow;
                }
                await db.SaveChangesAsync(ct);
            }
            catch (Exception ex) when (ex is DbUpdateException or InvalidOperationException or Npgsql.NpgsqlException)
            {
                // Ignore cache write error
            }
        }

        return result;
    }

    private async Task<List<string>> FetchInjuriesAsync(string matchId, CancellationToken ct)
    {
        var list = new List<string>();
        if (!matchId.StartsWith("apifb-", StringComparison.OrdinalIgnoreCase)) return list;
        var apiKey = config["MatchPulse:ApiFootballKey"];
        if (string.IsNullOrWhiteSpace(apiKey)) return list;
        var fixtureId = matchId["apifb-".Length..];
        var url = $"https://v3.football.api-sports.io/injuries?fixture={Uri.EscapeDataString(fixtureId)}";

        var (ok, uri, _) = await guard.ValidateAsync(url, ct);
        if (!ok || uri is null) return list;

        try
        {
            var client = httpFactory.CreateClient("sports");
            using var req = new HttpRequestMessage(HttpMethod.Get, uri);
            req.Headers.TryAddWithoutValidation("x-apisports-key", apiKey);
            using var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!res.IsSuccessStatusCode) return list;

            await using var stream = await res.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, new JsonDocumentOptions { MaxDepth = 16 }, ct);
            if (!doc.RootElement.TryGetProperty("response", out var resp) || resp.ValueKind != JsonValueKind.Array)
                return list;

            foreach (var el in resp.EnumerateArray().Take(12))
            {
                var pName = el.TryGetProperty("player", out var p) && p.TryGetProperty("name", out var pn) ? pn.GetString() : null;
                var reason = el.TryGetProperty("player", out var p2) && p2.TryGetProperty("reason", out var pr) ? pr.GetString() : null;
                var tName = el.TryGetProperty("team", out var t) && t.TryGetProperty("name", out var tn) ? tn.GetString() : null;
                if (!string.IsNullOrWhiteSpace(pName))
                    list.Add($"{pName} ({tName ?? "Team"}): {reason ?? "Absent"}");
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            // Return whatever we gathered
        }

        return list;
    }

    private async Task<AiAnalysisDto?> CallGeminiAsync(
        MatchWithPredictionDto item,
        List<string> injuries,
        string apiKey,
        bool isEl,
        CancellationToken ct)
    {
        var url = $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key={Uri.EscapeDataString(apiKey)}";
        var (ok, uri, _) = await guard.ValidateAsync(url, ct);
        if (!ok || uri is null) return null;

        var m = item.Match;
        var p = item.Prediction;
        var mo = item.MarketOdds;

        var payloadObj = new
        {
            match = $"{m.Home.Name} vs {m.Away.Name}",
            sport = m.Sport,
            league = m.League,
            country = m.Country,
            date = m.Date,
            time = m.Time,
            bestPick = p.BestPick,
            homeProb = Math.Round(p.HomeProb * 100, 1),
            drawProb = Math.Round(p.DrawProb * 100, 1),
            awayProb = Math.Round(p.AwayProb * 100, 1),
            expectedHome = p.ExpectedHome,
            expectedAway = p.ExpectedAway,
            homeLast5 = m.Home.Form,
            awayLast5 = m.Away.Form,
            homeGoalsOrPpg = m.Sport == "football" ? $"{m.Home.GoalsForAvg}/{m.Home.GoalsAgainstAvg}" : $"{m.Home.Ppg}/{m.Home.OppPpg}",
            awayGoalsOrPpg = m.Sport == "football" ? $"{m.Away.GoalsForAvg}/{m.Away.GoalsAgainstAvg}" : $"{m.Away.Ppg}/{m.Away.OppPpg}",
            homeB2B = m.Home.IsB2B,
            awayB2B = m.Away.IsB2B,
            referee = new { m.Referee.Name, m.Referee.IsEstimated, m.Referee.StatsEstimated, m.Referee.YellowPerGame, m.Referee.FoulsPerGame },
            marketOdds = mo is null ? null : new { mo.HomeOdd, mo.DrawOdd, mo.AwayOdd, mo.BestValuePct, mo.BestValueSide, mo.SharpBook, mo.SharpEdgePct, mo.SharpEdgeSide, mo.HomeDropPct, mo.AwayDropPct },
            injuries
        };

        var prompt = isEl
            ? $"Είσαι επαγγελματίας αθλητικός αναλυτής στοιχήματος. ΜΗΝ αλλάξεις τα μαθηματικά του μοντέλου. Βάσει ΜΟΝΟ των παρακάτω δεδομένων JSON (μην εφευρίσκεις παίκτες/τραυματισμούς που δεν υπάρχουν στο payload), επέστρεψε ΑΥΣΤΗΡΑ έγκυρο JSON με πεδία: tag ('High Value' | 'Solid' | 'Trap Game' | 'Skip'), confidenceAdjust (ακέραιος -10 έως +10), summary (2-3 προτάσεις στα ελληνικά), bullets (πίνακας 3-5 σύντομων bullets στα ελληνικά με τους βασικούς λόγους/απουσίες που οδηγούν στην πρόβλεψη), risks (πίνακας 1-3 κινδύνων στα ελληνικά), verdict ('Παίζεται' | 'Περίμενε ενδεκάδες' | 'Skip').\n\nJSON:\n{JsonSerializer.Serialize(payloadObj, JsonOpts)}"
            : $"You are a sharp sports betting analyst. Do NOT alter the math model outputs. Using ONLY the JSON payload below (do not invent players/injuries not in payload), return STRICT valid JSON with fields: tag ('High Value' | 'Solid' | 'Trap Game' | 'Skip'), confidenceAdjust (integer -10 to +10), summary (2-3 sentences), bullets (array of 3-5 concise bullets explaining key drivers/absences), risks (array of 1-3 risks), verdict ('Play' | 'Wait for lineups' | 'Skip').\n\nJSON:\n{JsonSerializer.Serialize(payloadObj, JsonOpts)}";

        var body = JsonSerializer.Serialize(new
        {
            contents = new[] { new { parts = new[] { new { text = prompt } } } },
            generationConfig = new { responseMimeType = "application/json", temperature = 0.25 }
        });

        try
        {
            var client = httpFactory.CreateClient("sports");
            using var req = new HttpRequestMessage(HttpMethod.Post, uri)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json")
            };
            using var res = await client.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) return null;

            await using var stream = await res.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, new JsonDocumentOptions { MaxDepth = 16 }, ct);
            var text = doc.RootElement
                .GetProperty("candidates")[0]
                .GetProperty("content")
                .GetProperty("parts")[0]
                .GetProperty("text").GetString();

            if (string.IsNullOrWhiteSpace(text)) return null;
            using var parsed = JsonDocument.Parse(text);
            var root = parsed.RootElement;

            var tag = root.TryGetProperty("tag", out var tEl) ? tEl.GetString() ?? "Solid" : "Solid";
            var adj = root.TryGetProperty("confidenceAdjust", out var cEl) && cEl.ValueKind == JsonValueKind.Number ? Math.Clamp(cEl.GetInt32(), -10, 10) : 0;
            var summary = root.TryGetProperty("summary", out var sEl) ? sEl.GetString() ?? "" : "";
            var verdict = root.TryGetProperty("verdict", out var vEl) ? vEl.GetString() ?? (isEl ? "Παίζεται" : "Play") : (isEl ? "Παίζεται" : "Play");
            var bullets = root.TryGetProperty("bullets", out var bEl) && bEl.ValueKind == JsonValueKind.Array
                ? bEl.EnumerateArray().Select(x => x.GetString() ?? "").Where(x => !string.IsNullOrWhiteSpace(x)).ToList()
                : [];
            var risks = root.TryGetProperty("risks", out var rEl) && rEl.ValueKind == JsonValueKind.Array
                ? rEl.EnumerateArray().Select(x => x.GetString() ?? "").Where(x => !string.IsNullOrWhiteSpace(x)).ToList()
                : [];

            return new AiAnalysisDto(
                MatchId: item.Match.Id,
                Mode: "gemini",
                Tag: tag,
                ConfidenceAdjust: adj,
                Summary: summary,
                Bullets: bullets,
                Risks: risks,
                Injuries: injuries,
                Verdict: verdict,
                UpdatedAt: DateTimeOffset.UtcNow.ToString("o"),
                Cached: false
            );
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or KeyNotFoundException or IndexOutOfRangeException)
        {
            return null;
        }
    }

    private static AiAnalysisDto BuildRuleBasedAnalysis(MatchWithPredictionDto item, List<string> injuries, bool isEl)
    {
        var m = item.Match;
        var p = item.Prediction;
        var mo = item.MarketOdds;
        var isFb = m.Sport == "football";
        var hasLast5 = (m.Home.Last5?.Count ?? 0) > 0 || (m.Away.Last5?.Count ?? 0) > 0;
        var bullets = new List<string>();
        var risks = new List<string>();
        var adj = 0;

        // 1. Form & expected scoring
        if (hasLast5)
        {
            var hForm = string.Join("", m.Home.Form.Take(5));
            var aForm = string.Join("", m.Away.Form.Take(5));
            bullets.Add(isEl
                ? $"Πρόσφατη φόρμα (Last-5): {m.Home.ShortName} [{hForm}] vs {m.Away.ShortName} [{aForm}]."
                : $"Recent form (Last-5): {m.Home.ShortName} [{hForm}] vs {m.Away.ShortName} [{aForm}].");
            if (isFb)
                bullets.Add(isEl
                    ? $"Μοντέλο xG / Γκολ: {m.Home.ShortName} {p.ExpectedHome:0.00} - {p.ExpectedAway:0.00} {m.Away.ShortName} (σύνολο {p.ExpectedTotal:0.00})."
                    : $"Projected xG / Goals: {m.Home.ShortName} {p.ExpectedHome:0.00} - {p.ExpectedAway:0.00} {m.Away.ShortName} (total {p.ExpectedTotal:0.00}).");
            else
                bullets.Add(isEl
                    ? $"Προβολή πόντων: {m.Home.ShortName} {p.ExpectedHome:0.0} - {p.ExpectedAway:0.0} {m.Away.ShortName} (σύνολο {p.ExpectedTotal:0.0})."
                    : $"Projected score: {m.Home.ShortName} {p.ExpectedHome:0.0} - {p.ExpectedAway:0.0} {m.Away.ShortName} (total {p.ExpectedTotal:0.0}).");
        }
        else
        {
            risks.Add(isEl ? "Λείπουν ακόμα πραγματικά Last-5 στατιστικά ομάδων." : "Real Last-5 team stats are not available yet.");
            adj -= 6;
        }

        // 2. Market EV & Sharp edge
        if (mo?.BestValuePct is >= 4.0)
        {
            adj += 4;
            bullets.Add(isEl
                ? $"Θετική αξία αγοράς (+EV): +{mo.BestValuePct:0.0}% στην πλευρά «{mo.BestValueSide}»."
                : $"Positive market value (+EV): +{mo.BestValuePct:0.0}% on side {mo.BestValueSide}.");
        }
        if (mo?.SharpEdgePct is >= 2.0 && !string.IsNullOrEmpty(mo.SharpBook))
        {
            adj += 3;
            bullets.Add(isEl
                ? $"No-Vig Edge έναντι {mo.SharpBook}: +{mo.SharpEdgePct:0.0}% ({mo.SharpEdgeSide})."
                : $"No-Vig edge vs {mo.SharpBook}: +{mo.SharpEdgePct:0.0}% ({mo.SharpEdgeSide}).");
        }
        if (mo?.HomeDropPct is >= 5.0)
            bullets.Add(isEl ? $"Πτώση απόδοσης γηπεδούχου: -{mo.HomeDropPct:0.0}% από το άνοιγμα." : $"Home odds dropped -{mo.HomeDropPct:0.0}% from opening.");
        if (mo?.AwayDropPct is >= 5.0)
            bullets.Add(isEl ? $"Πτώση απόδοσης φιλοξενούμενου: -{mo.AwayDropPct:0.0}% από το άνοιγμα." : $"Away odds dropped -{mo.AwayDropPct:0.0}% from opening.");

        // 3. Injuries / absences
        if (injuries.Count > 0)
        {
            adj -= Math.Min(6, injuries.Count >= 4 ? 5 : 2);
            bullets.Add(isEl
                ? $"Καταγεγραμμένες απουσίες ({injuries.Count}): {string.Join(" • ", injuries.Take(3))}."
                : $"Reported absences ({injuries.Count}): {string.Join(" • ", injuries.Take(3))}.");
            risks.Add(isEl ? "Επιβεβαίωσε τις ενδεκάδες πριν ποντάρεις λόγω απουσιών." : "Confirm starting lineups before betting due to absences.");
        }

        // 4. Fatigue / B2B
        if (m.Home.IsB2B)
        {
            adj -= 2;
            risks.Add(isEl ? $"{m.Home.Name}: κόπωση Back-to-Back." : $"{m.Home.Name}: Back-to-Back fatigue.");
        }
        if (m.Away.IsB2B)
        {
            adj += 1;
            bullets.Add(isEl ? $"{m.Away.Name}: κόπωση Back-to-Back." : $"{m.Away.Name}: Back-to-Back fatigue.");
        }

        // 5. Referee
        if (!m.Referee.IsEstimated && !m.Referee.StatsEstimated)
        {
            bullets.Add(isEl
                ? $"Διαιτητής: {m.Referee.Name} (μ.ό. {m.Referee.YellowPerGame:0.0} κίτρινες / {m.Referee.FoulsPerGame:0.0} φάουλ)."
                : $"Referee: {m.Referee.Name} (avg {m.Referee.YellowPerGame:0.0} yellows / {m.Referee.FoulsPerGame:0.0} fouls).");
        }
        else
        {
            risks.Add(isEl ? "Δεν υπάρχουν ακόμα επιβεβαιωμένα στατιστικά διαιτητή." : "Confirmed referee stats are not yet available.");
        }

        if (risks.Count == 0)
            risks.Add(isEl ? "Φυσιολογική διακύμανση — τήρησε bankroll management (Quarter-Kelly)." : "Normal variance — stick to bankroll management (Quarter-Kelly).");

        var tag = !hasLast5 && mo is null ? "Skip"
            : (mo?.BestValuePct >= 6.0 || mo?.SharpEdgePct >= 3.0) ? "High Value"
            : injuries.Count >= 5 ? "Trap Game"
            : p.BestPick.Confidence >= 65 ? "Solid"
            : "Trap Game";

        var verdict = tag == "Skip" ? (isEl ? "Skip" : "Skip")
            : tag == "Trap Game" ? (isEl ? "Περίμενε ενδεκάδες" : "Wait for lineups")
            : (isEl ? "Παίζεται" : "Play");

        var summary = isEl
            ? $"Αξιολόγηση για «{p.BestPick.Label}» ({p.BestPick.Confidence}%, fair @{p.BestPick.FairOdd:0.00}). {p.BestPick.Reason}."
            : $"Assessment for {p.BestPick.Label} ({p.BestPick.Confidence}%, fair @{p.BestPick.FairOdd:0.00}). {p.BestPick.Reason}.";

        return new AiAnalysisDto(
            MatchId: m.Id,
            Mode: "rules",
            Tag: tag,
            ConfidenceAdjust: Math.Clamp(adj, -10, 10),
            Summary: summary,
            Bullets: bullets,
            Risks: risks,
            Injuries: injuries,
            Verdict: verdict,
            UpdatedAt: DateTimeOffset.UtcNow.ToString("o"),
            Cached: false
        );
    }
}
