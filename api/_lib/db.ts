import { neon } from "@neondatabase/serverless";

export function getSql() {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  return neon(url);
}

export async function ensureTables() {
  const sql = getSql();
  if (!sql) return;
  try {
    await sql`CREATE TABLE IF NOT EXISTS daily_slates (
      "CacheKey" varchar(128) PRIMARY KEY,
      "Date" varchar(16) NOT NULL,
      "Lang" varchar(8) NOT NULL,
      "Mode" varchar(16) NOT NULL,
      "PayloadJson" text NOT NULL,
      "UpdatedAt" timestamptz NOT NULL DEFAULT now()
    )`;
    await sql`CREATE TABLE IF NOT EXISTS odds_snapshots (
      "Id" bigserial PRIMARY KEY,
      "MatchId" varchar(96) NOT NULL,
      "Sport" varchar(24) NOT NULL,
      "HomeTeam" varchar(128) NOT NULL,
      "AwayTeam" varchar(128) NOT NULL,
      "HomeOdd" double precision,
      "DrawOdd" double precision,
      "AwayOdd" double precision,
      "TotalLine" double precision,
      "OverOdd" double precision,
      "UnderOdd" double precision,
      "BookmakerCount" integer NOT NULL DEFAULT 0,
      "CapturedAt" timestamptz NOT NULL DEFAULT now()
    )`;
    await sql`CREATE TABLE IF NOT EXISTS team_stats_cache (
      "Key" varchar(160) PRIMARY KEY,
      "Sport" varchar(24) NOT NULL,
      "TeamName" varchar(128) NOT NULL,
      "Season" varchar(16) NOT NULL,
      "PayloadJson" text NOT NULL,
      "UpdatedAt" timestamptz NOT NULL DEFAULT now()
    )`;
    await sql`CREATE TABLE IF NOT EXISTS ai_analyses (
      "MatchId" varchar(96) NOT NULL,
      "Lang" varchar(8) NOT NULL,
      "Mode" varchar(16) NOT NULL,
      "PayloadJson" text NOT NULL,
      "UpdatedAt" timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY ("MatchId", "Lang")
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_odds_snapshots_match_cap ON odds_snapshots ("MatchId", "CapturedAt")`;
    await sql`CREATE INDEX IF NOT EXISTS idx_daily_slates_date_upd ON daily_slates ("Date", "UpdatedAt" DESC)`;
  } catch (err) {
    console.error("Neon ensureTables error:", err);
  }
}
