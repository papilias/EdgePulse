# Conversation History — MatchPulse Global

## Turn 1 — Initial Build (Zero-Dependency v1)
- Built `matchpulse-pro/` (HTML5 + CSS3 + vanilla JS + PowerShell `HttpListener` proxy) because this PC had no Node.js, no Python, and only `.NET` runtimes (`8.0.8` & `10.0.14`) without a `.NET SDK`.
- Features: worldwide football (37-league catalog + 36 demo matches across 22+ countries/divisions), 5 NBA, 5 EuroLeague, Last-5 team stats, referee analytics, Dixon-Coles/Poisson & Pace/ORtg predictions, interactive simulator, Greek/English UI, analysis slip, and `LIVE / HYBRID / DEMO` transparency.

## Turn 2 — Portable Package Request & Stack Question
- User asked for the code packaged with history to move to another PC, and asked whether it was `.NET + React` (like `ipapadodimas.eu`).
- Created `matchpulse-pro-portable.zip`, `PROJECT_HANDOFF.md`, and `CONVERSATION_HISTORY.md`, explaining the PC lacked Node.js and `.NET SDK`.

## Turn 3 — Full Rewrite to .NET 10 + React (Security Compliant)
- User asked where the package is and requested a full conversion to **`.NET 10` + `React`**, **full security compliant**.
- Built `matchpulse-dotnet-react/`:
  - **Backend (`backend/MatchPulse.Api`):** ASP.NET Core Web API (`net10.0`), native OpenAPI 3.1 (`Microsoft.AspNetCore.OpenApi`), `TreatWarningsAsErrors=true`, `latest-recommended` analyzers.
  - **Security Compliance (`SECURITY.md`):** Strict SSRF guard (HTTPS-only, host allowlist, private/loopback/link-local/ULA DNS blocking, redirects disabled, 5 MB cap), strict CSP & OWASP headers middleware, Kestrel banner removal & 64 KB body limit, IP rate limiting (`60/min` API, `20/min` proxy), locked-down CORS, RFC 7807 `ProblemDetails`, header-only optional API keys (no cache leakage across keyed requests, `user-secrets` ready), TLS 1.2/1.3 only.
  - **Frontend (`frontend/matchpulse-web`):** React 18 + TypeScript 5 (`strict: true`) + Vite 5, zero `dangerouslySetInnerHTML`, custom inline SVG charts, server-backed simulator (`POST /api/matches/{id}/simulate`), Greek/English toggle, session-only optional API keys.
- Verified statically: **23/23** `.cs`/`.ts`/`.tsx` files balanced braces/parens; **0** unsafe XSS/CORS/secret patterns.
- Could not run `dotnet build` / `npm install && npm run build` on original PC because **.NET 10 SDK** and **Node.js** are not installed there. See `PROJECT_HANDOFF.md` for exact target-PC commands.

## Turn 4 — Remove Docker Files & Finalize
- Removed all Docker/Nginx files (`docker-compose.yml`, both `Dockerfile`s, `nginx.conf`) per user request.
- Updated `README.md` with single-server Kestrel/IIS publish instructions (no Docker), cleaned `SECURITY.md`, added keyboard accessibility (`onKeyUp`) to simulator sliders, and rebuilt `matchpulse-dotnet-react-portable.zip`.
