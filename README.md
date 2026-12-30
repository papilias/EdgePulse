# ⚽🏀 MatchPulse Global

**MatchPulse Global** is a security-hardened full-stack sports analytics platform for **worldwide Football (all countries & divisions), NBA, and EuroLeague** — featuring Last-5 team statistics, referee analytics, Poisson/Dixon-Coles & Pace/ORtg predictions, and an interactive server-backed simulator.

![.NET 10](https://img.shields.io/badge/.NET-10.0-512BD4?logo=dotnet&logoColor=white)
![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![TypeScript 5](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Vite 5](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)
![Security Hardened](https://img.shields.io/badge/Security-OWASP%20Hardened-2ea44f)

---

## ✨ Features

- **Multi-Sport Coverage**: Worldwide Football (37-league catalog across 22+ countries/divisions), NBA, and EuroLeague.
- **Team & Referee Analytics**: Last-5 form metrics, boxscore stats, assigned referees, and referee tendency statistics.
- **Predictive Modeling**:
  - **Football**: Poisson / Dixon-Coles goal-expectation model.
  - **Basketball**: Pace / Offensive Rating (ORtg) projection model.
- **Interactive Simulator**: Server-backed scenario simulator (`POST /api/matches/{id}/simulate`) with keyboard-accessible sliders and real-time probability updates.
- **Live Sync & Transparency**: Supports live data syncing (ESPN Soccer, ESPN NBA, EuroLeague v2) with clear `LIVE / HYBRID / DEMO` indicators.
- **Bilingual UI**: Seamless Greek (`ΕΛ`) and English (`EN`) switching.
- **Custom SVG Visualizations**: Lightweight inline SVG charts with zero heavy charting dependencies.

---

## 🏗️ Architecture

```
Betting/
├── MatchPulse.sln
├── backend/
│   └── MatchPulse.Api/        # ASP.NET Core Web API (.NET 10 / net10.0)
│       ├── Controllers/       # Matches, Referees, SSRF-guarded Proxy
│       ├── Middleware/        # OWASP Security Headers & CSP
│       ├── Models/            # DTOs & validated request contracts
│       └── Services/          # PredictionEngine, LiveSportsService, SafeHttpGuard
└── frontend/
    └── matchpulse-web/        # React 18 + TypeScript 5 (strict) + Vite 5
        └── src/
            ├── components/    # Charts, MatchRow, MatchDetailDrawer, SlipDrawer, SettingsModal
            ├── api.ts         # Session-only API key handling
            └── i18n.ts        # Greek (ΕΛ) / English (EN) translations
```

| Layer | Technology |
|---|---|
| **Backend** | ASP.NET Core Web API (`net10.0`), Native OpenAPI 3.1 (`Microsoft.AspNetCore.OpenApi`), `TreatWarningsAsErrors`, `latest-recommended` analyzers |
| **Frontend** | React 18, TypeScript 5 (`strict: true`), Vite 5, custom inline SVG charts |
| **Security** | SSRF Guard, strict CSP & OWASP headers, IP rate limiting, RFC 7807 `ProblemDetails`, TLS 1.2/1.3, locked-down CORS |

---

## 📋 Prerequisites

- [.NET 10 SDK](https://dotnet.microsoft.com/) (`dotnet --version` → `10.x`)
- [Node.js 20+](https://nodejs.org/) (`node -v`, `npm -v`)

---

## 🚀 Getting Started (Development)

### 1. Start the .NET 10 API (`http://localhost:5080`)

```powershell
cd backend/MatchPulse.Api

# Optional: store API keys securely via User Secrets (never commit keys!)
# dotnet user-secrets set "MatchPulse:ApiFootballKey" "YOUR_KEY"
# dotnet user-secrets set "MatchPulse:FootballDataKey" "YOUR_KEY"

dotnet restore
dotnet build
dotnet run --urls "http://localhost:5080"
```

- **Health check**: `http://localhost:5080/api/health`
- **OpenAPI spec (Dev)**: `http://localhost:5080/openapi/v1.json`

### 2. Start the React + Vite Frontend (`http://localhost:5173`)

```powershell
cd frontend/matchpulse-web
npm install
npm run build
npm run dev
```

Vite automatically proxies `/api/*` requests to `http://localhost:5080`.

---

## 📦 Single-Server Production Publish

Build the React app into `wwwroot/` and serve both the frontend and API from Kestrel / IIS:

```powershell
cd frontend/matchpulse-web
npm install
npm run build
Copy-Item -Recurse -Force dist\* ..\..\backend\MatchPulse.Api\wwwroot\

cd ..\..\backend\MatchPulse.Api
dotnet publish -c Release -o ..\..\publish
```

---

## 🔒 Security

MatchPulse Global is built with OWASP / ASP.NET Core best practices out of the box:

- **SSRF Protection**: HTTPS-only outbound proxy, strict host allowlist, private/loopback/link-local IP blocking via DNS resolution, redirects disabled, 5 MB response cap.
- **Security Headers**: Strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, `CORP`, and `HSTS` (Production).
- **Rate Limiting**: Fixed-window per IP (`60 req/min` on `/api/*`, `20 req/min` on `/api/proxy`).
- **Secrets Hygiene**: No hardcoded keys; optional user-provided keys are kept in **session memory only** on the client and forwarded via HTTP headers.
- **XSS Prevention**: Zero `dangerouslySetInnerHTML`, strict TypeScript, disabled production sourcemaps.

See [SECURITY.md](SECURITY.md) for the complete compliance checklist.

---

## 📚 Additional Documentation

- [PROJECT_HANDOFF.md](PROJECT_HANDOFF.md) — Evolution history and target-PC verification checklist
- [SECURITY.md](SECURITY.md) — Complete OWASP / ASP.NET Core security checklist
- [CONVERSATION_HISTORY.md](CONVERSATION_HISTORY.md) — Project build log and design decisions
