using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using MatchPulse.Api.Data;
using MatchPulse.Api.Middleware;
using MatchPulse.Api.Services;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

// Hardened Kestrel configuration: hide Server header, limit request body size
builder.WebHost.ConfigureKestrel(kestrel =>
{
    kestrel.AddServerHeader = false;
    kestrel.Limits.MaxRequestBodySize = 64 * 1024; // 64 KB
    kestrel.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(15);
});

builder.Services.AddProblemDetails();

builder.Services.AddControllers()
    .AddJsonOptions(opts =>
    {
        opts.JsonSerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
        opts.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
        opts.JsonSerializerOptions.MaxDepth = 16;
    });

// Native .NET 10 OpenAPI 3.1 (development only)
builder.Services.AddOpenApi();
builder.Services.AddMemoryCache();

// Rate limiting per client IP to mitigate abuse & DoS
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    options.AddPolicy("api", ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 60,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            }));

    options.AddPolicy("proxy", ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 20,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            }));
});

// Strict HTTPS-only HttpClient with auto-redirects DISABLED to prevent SSRF redirect bypasses
builder.Services.AddHttpClient("sports", client =>
{
    client.Timeout = TimeSpan.FromSeconds(10);
    client.MaxResponseContentBufferSize = 5 * 1024 * 1024; // 5 MB cap
    client.DefaultRequestHeaders.UserAgent.ParseAdd("MatchPulseGlobal-Net10/1.0");
})
.ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,
    AutomaticDecompression = System.Net.DecompressionMethods.GZip | System.Net.DecompressionMethods.Deflate,
    PooledConnectionLifetime = TimeSpan.FromMinutes(5),
    SslOptions = new System.Net.Security.SslClientAuthenticationOptions
    {
        EnabledSslProtocols = System.Security.Authentication.SslProtocols.Tls12 | System.Security.Authentication.SslProtocols.Tls13
    }
});

// Locked-down CORS policy (never AllowAnyOrigin)
var allowedOrigins = builder.Configuration.GetSection("MatchPulse:AllowedOrigins").Get<string[]>()
    ?? ["http://localhost:5173", "http://127.0.0.1:5173"];

builder.Services.AddCors(opts =>
{
    opts.AddPolicy("Frontend", policy =>
    {
        policy.WithOrigins(allowedOrigins)
              .WithMethods("GET", "POST")
              .WithHeaders("Content-Type", "x-apisports-key", "X-Auth-Token", "X-EuroLeague-Season");
    });
});

// HSTS for production HTTPS deployments
builder.Services.AddHsts(options =>
{
    options.Preload = true;
    options.IncludeSubDomains = true;
    options.MaxAge = TimeSpan.FromDays(365);
});

// Optional Neon PostgreSQL database (configured via dotnet user-secrets / env var)
var dbConn = builder.Configuration.GetConnectionString("MatchPulseDb");
if (!string.IsNullOrWhiteSpace(dbConn))
{
    builder.Services.AddDbContext<MatchPulseDbContext>(opts => opts.UseNpgsql(dbConn));
}

builder.Services.AddSingleton<PredictionEngine>();
builder.Services.AddSingleton<SafeHttpGuard>();
builder.Services.AddScoped<OddsService>();
builder.Services.AddScoped<LiveSportsService>();
builder.Services.AddScoped<MatchAggregatorService>();
builder.Services.AddScoped<AiAnalysisService>();

var app = builder.Build();

// Ensure Postgres tables exist when connection string is configured
if (!string.IsNullOrWhiteSpace(dbConn))
{
    using var scope = app.Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<MatchPulseDbContext>();
    await db.Database.EnsureCreatedAsync();
    await db.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS ai_analyses (
            "MatchId" varchar(96) NOT NULL,
            "Lang" varchar(8) NOT NULL,
            "Mode" varchar(16) NOT NULL,
            "PayloadJson" text NOT NULL,
            "UpdatedAt" timestamptz NOT NULL,
            CONSTRAINT "PK_ai_analyses" PRIMARY KEY ("MatchId", "Lang")
        );
        CREATE TABLE IF NOT EXISTS referee_stats (
            "RefereeName" varchar(128) NOT NULL,
            "Sport" varchar(24) NOT NULL,
            "GamesCount" integer NOT NULL,
            "TotalYellows" integer NOT NULL,
            "TotalReds" integer NOT NULL,
            "TotalFouls" integer NOT NULL,
            "TotalPenalties" integer NOT NULL,
            "RecordedMatchIdsJson" text NOT NULL,
            "UpdatedAt" timestamptz NOT NULL,
            CONSTRAINT "PK_referee_stats" PRIMARY KEY ("RefereeName")
        );
        """);
}

app.UseExceptionHandler(); // Returns RFC 7807 ProblemDetails without leaking stack traces

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}
else
{
    app.UseHsts();
    app.UseHttpsRedirection();
}

app.UseMiddleware<SecurityHeadersMiddleware>();
app.UseCors("Frontend");
app.UseRateLimiter();

app.UseDefaultFiles();
app.UseStaticFiles();

app.MapControllers().RequireRateLimiting("api");
app.MapFallbackToFile("index.html");

app.Run();
