namespace MatchPulse.Api.Middleware;

public sealed class SecurityHeadersMiddleware(RequestDelegate next, IWebHostEnvironment env)
{
    public async Task InvokeAsync(HttpContext context)
    {
        var headers = context.Response.Headers;

        headers["X-Content-Type-Options"] = "nosniff";
        headers["X-Frame-Options"] = "DENY";
        headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
        headers["Cross-Origin-Opener-Policy"] = "same-origin";
        headers["Cross-Origin-Resource-Policy"] = "same-origin";
        headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
        headers["X-Permitted-Cross-Domain-Policies"] = "none";

        // Strict CSP: disallow inline scripts/objects/frames, lock connect-src to self
        var csp = env.IsDevelopment()
            ? "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://media.api-sports.io https://a.espncdn.com https://media-cdn.incrowdsports.com https://media-cdn.cortextech.io https://flagcdn.com; connect-src 'self' http://localhost:5173 ws://localhost:5173; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
            : "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://media.api-sports.io https://a.espncdn.com https://media-cdn.incrowdsports.com https://media-cdn.cortextech.io https://flagcdn.com; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

        headers["Content-Security-Policy"] = csp;

        await next(context);
    }
}
