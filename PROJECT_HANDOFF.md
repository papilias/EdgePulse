# MatchPulse Global — Project History & Handoff (.NET 10 + React Edition)

## 1. Original User Request (2026-12-30)
Build a web app that fetches daily matches from **all football leagues & countries worldwide**, **NBA**, and **EuroLeague**, showing all matches, team statistics from recent games, assigned referees & referee stats, and predictions.

## 2. Evolution History
1. **v1 (`matchpulse-pro/`):** Zero-dependency HTML + CSS + vanilla JS + PowerShell `HttpListener` proxy (built because original PC had no Node.js, no Python, and only `.NET` runtimes 8.0.8 / 10.0.14 with **no .NET SDK**).
2. **v2 (`matchpulse-dotnet-react/` — THIS FOLDER):** Complete rewrite to **ASP.NET Core Web API (.NET 10 / `net10.0`) + React 18 (TypeScript 5, Vite 5)** with full security compliance (see `SECURITY.md`).

## 3. Exact Paths on Original PC
- `.NET 10 + React` folder: `C:\Users\Bartholomew\.gemini\antigravity\scratch\matchpulse-dotnet-react`
- `.NET 10 + React` portable ZIP: `C:\Users\Bartholomew\.gemini\antigravity\scratch\matchpulse-dotnet-react-portable.zip`
- Legacy zero-dependency folder: `C:\Users\Bartholomew\.gemini\antigravity\scratch\matchpulse-pro`

## 4. What Still Needs to Run on a PC with .NET 10 SDK + Node.js 20+
Because the original PC lacked both the **.NET 10 SDK** and **Node.js/npm**, the rewrite could **not** be compiled or live-tested there. On the target PC:
1. `cd backend/MatchPulse.Api && dotnet restore && dotnet build` (fix any strict analyzer warning if `latest-recommended` flags one)
2. `dotnet run --urls "http://localhost:5080"`
3. `cd frontend/matchpulse-web && npm install && npm run build && npm run dev`
4. Open `http://localhost:5173`, press `F12`, test **Live Συγχρονισμός** against ESPN Soccer, ESPN NBA, and EuroLeague v2, and test the server-side simulator (`POST /api/matches/{id}/simulate`).
5. Optional next upgrades: EF Core + PostgreSQL/SQLite for persisting historical referee stats & boxscores, real unit tests (xUnit + Vitest), GitHub Actions CI/CD.

## 5. Resume Prompt for New PC
> Read `PROJECT_HANDOFF.md` and `SECURITY.md`. Run `dotnet build` on `backend/MatchPulse.Api` and `npm install && npm run build` on `frontend/matchpulse-web`, fix any compiler or analyzer warnings, launch both services, and verify live ESPN/EuroLeague syncing and the simulator in Chrome DevTools.
