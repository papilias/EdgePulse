# Security Compliance Checklist — MatchPulse Global (.NET 10 + React)

| Control | Implementation | Location |
|---|---|---|
| **SSRF Protection** | HTTPS-only, default port 443 only, rejects URL credentials, strict host allowlist, DNS lookup blocks private/loopback/link-local/ULA IPs, auto-redirects disabled (`AllowAutoRedirect = false`), 5 MB response cap | `Services/SafeHttpGuard.cs`, `Program.cs` |
| **Security Headers** | Strict `Content-Security-Policy` (no `unsafe-inline` scripts, `object-src 'none'`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, `CORP`, `HSTS` (Prod) | `Middleware/SecurityHeadersMiddleware.cs` |
| **Server Banner Removal** | `kestrel.AddServerHeader = false` | `Program.cs` |
| **Rate Limiting** | Fixed-window per IP (`60 req/min` on `/api/*`, `20 req/min` on `/api/proxy`), returns `429` | `Program.cs`, `ProxyController.cs` |
| **Input Validation** | `DateOnly.TryParseExact("yyyy-MM-dd")`, regex validation on `matchId` & `euroSeason`, `[Range]` annotations on simulation weights, `MaxRequestBodySize = 64 KB`, `JsonDocumentOptions.MaxDepth = 20` | `Controllers/*.cs`, `Models/MatchDtos.cs` |
| **CORS Lockdown** | Explicit origin allowlist (never `AllowAnyOrigin`), explicit methods (`GET`, `POST`) and headers | `Program.cs` |
| **Error Handling** | RFC 7807 `ProblemDetails` via `UseExceptionHandler()` — no stack traces leaked | `Program.cs` |
| **Secrets Management** | Zero hardcoded keys; `dotnet user-secrets` / env vars / per-request headers only; zero caching on keyed requests; React keeps optional keys in memory only (not `localStorage`) | `MatchPulse.Api.csproj`, `src/api.ts`, `SettingsModal.tsx` |
| **XSS Prevention** | Zero `dangerouslySetInnerHTML`, zero raw HTML injection, strict TypeScript (`strict: true`), Vite sourcemaps disabled | `frontend/matchpulse-web/src/**` |
| **TLS Hardening** | TLS 1.2 & TLS 1.3 only for outbound upstream requests | `Program.cs` |
| **Build Hygiene** | `TreatWarningsAsErrors=true`, `AnalysisLevel=latest-recommended`, `strict: true` | `.csproj`, `tsconfig.json` |

## Important Deployment Note
Before exposing publicly over the internet:
1. Terminate TLS (HTTPS) via Kestrel/IIS/reverse proxy with valid certificates.
2. Replace `AllowedHosts` and `MatchPulse:AllowedOrigins` with your exact production domain.
3. Add authentication (e.g., ASP.NET Core Identity / JWT / OIDC) if exposing paid API keys to multiple users.
4. Keep NuGet/npm packages updated with `dotnet list package --vulnerable` and `npm audit`.
