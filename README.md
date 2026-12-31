# ⚡ EdgePulse — Live Sports Analytics & Value Betting

**EdgePulse** is a full-stack sports analytics platform for **worldwide Football, NBA, and EuroLeague** — featuring real-time fixtures, team crests, Last-5 form, live boxscores, pitch lineups with live substitutions, referee analytics, multi-bookmaker odds, **+EV Value Bets**, **Surebets**, **Dropping Odds**, **CLV tracking**, and a **10,000-run Match Simulator**.

![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![TypeScript 5](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Vite 5](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)
![Neon Postgres](https://img.shields.io/badge/Neon-PostgreSQL-00e599?logo=postgresql&logoColor=black)
![Vercel Ready](https://img.shields.io/badge/Deploy-Vercel%20(lhr1)-000000?logo=vercel&logoColor=white)

---

## ✨ Key Features

- **Multi-Sport Live Coverage**: Football (worldwide + Women tab), NBA, and EuroLeague — strictly localized to `Europe/Athens` date & time (`DD/MM/YYYY`).
- **Real Data Sources (7 Providers)**:
  - **API-Football v3** (fixtures, live scores/minutes, team logos, lineups, substitutions, boxscores, injuries, referees)
  - **Football-Data.org v4** (top European leagues cross-check)
  - **ESPN NBA** (live slate, real season & home/road records, logos, boxscores)
  - **EuroLeague API v2** (real Last-5, PPG/ORtg/DRtg, strength, H2H, logos, boxscores)
  - **The Odds API** (multi-bookmaker odds, **+EV Value Bets** across `1X2/ML` & `Over/Under`, **Surebets**)
  - **OpenLigaDB** & **TheSportsDB** (free Last-5 enrichment cached in Neon)
- **Live Match Center**:
  - **Lineups & Pitch**: SVG football pitch with exact formation coordinates + live substitutions updating players in-place.
  - **Live Stats & Players**: Corners, Offsides, Yellow/Red Cards, Shots, Possession, Injuries, Top Players & In-Play Signals.
  - **Match Simulator**: 10,000-scenario match simulation with exact score probabilities.
- **Sharp Betting Tools**:
  - **Value Bets (+EV)**, **Surebet / Arbitrage**, **Dropping Odds**, **Trends & Streaks**, **Hit-Rate & CLV Tracker**
  - **Smart Search** (`over 2.5`, `gg`, `ev`, `drop`, `arb`, `ref` / `διαιτητής`)
  - **Favorite Leagues** pinning (persisted locally) & **Analysis Slip** with combined odds & Kelly staking
  - **PWA Ready** (installable on mobile with custom EdgePulse icon)

---

## 🚀 Deploy on Vercel (1 Host — Frontend + API)

1. Import **`papilias/EdgePulse`** in **Vercel** (`vercel.json` is pre-configured with region `lhr1` London, right next to Neon `eu-west-2`).
2. Add Environment Variables in Vercel (never commit keys to Git):
   - `DATABASE_URL` — Neon PostgreSQL connection string
   - `API_FOOTBALL_KEY` — API-Football v3 key
   - `ODDS_API_KEY` — The Odds API key
   - `FOOTBALL_DATA_KEY` — Football-Data.org v4 token *(optional)*
3. Connect your custom domain (e.g. via **Porkbun** DNS).

---

## 💻 Local Development (.NET 10 Single-Server Option)

```powershell
# Store keys safely in User Secrets (never commit!)
cd backend/MatchPulse.Api
dotnet user-secrets set "ConnectionStrings:MatchPulseDb" "Host=..."
dotnet user-secrets set "MatchPulse:ApiFootballKey" "YOUR_KEY"
dotnet user-secrets set "MatchPulse:FootballDataKey" "YOUR_KEY"
dotnet user-secrets set "MatchPulse:OddsApiKey" "YOUR_KEY"

# Build React into wwwroot/ and run
cd ../../frontend/matchpulse-web
npm install && npm run build
Copy-Item -Recurse -Force dist\* ..\..\backend\MatchPulse.Api\wwwroot\

cd ../../backend/MatchPulse.Api
$env:ASPNETCORE_ENVIRONMENT="Development"
dotnet run --urls "http://localhost:5080"
```

---

## 🔒 Security

- Strict **SSRF Guard** (`SafeHttpGuard.cs`), HTTPS-only outbound allowlist, private IP blocking, TLS 1.2/1.3.
- Strict **CSP** & OWASP security headers, IP rate limiting, zero secrets in source control.
- See [SECURITY.md](SECURITY.md) for the full compliance checklist.
