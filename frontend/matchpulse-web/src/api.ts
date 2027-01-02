import type { AiAnalysisDto, BacktestResultDto, BetsResponseDto, EloDataDto, HitRateDto, Lang, MatchCenterDto, PerformanceDataDto, PredictionDto, ProviderSettings, SlateResponseDto } from "./types";

const BASE = "/api";

export async function fetchSlate(
  date: string,
  live: boolean,
  lang: Lang,
  settings: ProviderSettings
): Promise<SlateResponseDto> {
  const params = new URLSearchParams({
    date,
    live: String(live),
    fallback: String(settings.useFallback),
    lang
  });

  const headers: Record<string, string> = {};
  if (settings.apiFootballKey.trim()) headers["x-apisports-key"] = settings.apiFootballKey.trim();
  if (settings.footballDataKey.trim()) headers["X-Auth-Token"] = settings.footballDataKey.trim();
  if (settings.euroSeason.trim()) headers["X-EuroLeague-Season"] = settings.euroSeason.trim();

  const res = await fetch(`${BASE}/matches?${params.toString()}`, { headers });
  if (!res.ok) {
    throw new Error(`API ${res.status}`);
  }
  return (await res.json()) as SlateResponseDto;
}

export async function simulateMatch(
  matchId: string,
  date: string,
  formWeight: number,
  homeAdv: number,
  refWeight: number,
  lang: Lang
): Promise<PredictionDto> {
  const params = new URLSearchParams({ date });
  const res = await fetch(`${BASE}/matches/${encodeURIComponent(matchId)}/simulate?${params.toString()}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ formWeight, homeAdv, refWeight, lang })
  });
  if (!res.ok) {
    throw new Error(`Simulate ${res.status}`);
  }
  return (await res.json()) as PredictionDto;
}

export async function fetchHealth(): Promise<{ ok: boolean; runtime: string; security: string }> {
  const res = await fetch(`${BASE}/health`);
  if (!res.ok) throw new Error("Health check failed");
  return (await res.json()) as { ok: boolean; runtime: string; security: string };
}

export async function fetchMatchCenter(matchId: string, sport: string): Promise<MatchCenterDto> {
  const params = new URLSearchParams({ sport });
  const res = await fetch(`${BASE}/matches/${encodeURIComponent(matchId)}/stats?${params.toString()}`);
  if (!res.ok) throw new Error(`Stats ${res.status}`);
  return (await res.json()) as MatchCenterDto;
}

export async function fetchHitRate(): Promise<HitRateDto> {
  const res = await fetch(`${BASE}/analytics/hitrate`);
  if (!res.ok) throw new Error(`HitRate ${res.status}`);
  return (await res.json()) as HitRateDto;
}

export async function fetchAiAnalysis(
  matchId: string,
  date: string,
  lang: Lang,
  refresh = false,
  question = ""
): Promise<AiAnalysisDto> {
  const params = new URLSearchParams({ date, lang, refresh: String(refresh) });
  if (question.trim()) params.set("q", question.trim());
  const res = await fetch(`${BASE}/matches/${encodeURIComponent(matchId)}/ai-analysis?${params.toString()}`, {
    method: "POST"
  });
  if (!res.ok) throw new Error(`AI Analysis ${res.status}`);
  return (await res.json()) as AiAnalysisDto;
}

export async function fetchBacktest(
  minEv: number,
  minConf: number,
  sport: string,
  div1Only: boolean
): Promise<BacktestResultDto> {
  const params = new URLSearchParams({
    minEv: String(minEv),
    minConf: String(minConf),
    sport,
    div1Only: String(div1Only)
  });
  const res = await fetch(`${BASE}/analytics/backtest?${params.toString()}`);
  if (!res.ok) throw new Error(`Backtest ${res.status}`);
  return (await res.json()) as BacktestResultDto;
}

export async function fetchBets(): Promise<BetsResponseDto> {
  const res = await fetch(`${BASE}/bets`);
  if (!res.ok) throw new Error(`Bets ${res.status}`);
  return (await res.json()) as BetsResponseDto;
}

export async function placeBet(payload: { matchId: string; matchup: string; league: string; pick: string; odd: number; stake: number }): Promise<void> {
  const res = await fetch(`${BASE}/bets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`PlaceBet ${res.status}`);
}

export async function deleteBet(id: number): Promise<void> {
  await fetch(`${BASE}/bets?id=${encodeURIComponent(String(id))}`, { method: "DELETE" });
}

export async function fetchEloData(): Promise<EloDataDto> {
  const res = await fetch(`${BASE}/analytics/elo`);
  if (!res.ok) throw new Error(`Elo ${res.status}`);
  return (await res.json()) as EloDataDto;
}

export async function fetchDailyBriefing(date: string, lang: Lang, refresh = false): Promise<{ mode: string; headline: string; bullets: string[]; cached?: boolean }> {
  const params = new URLSearchParams({ date, lang, refresh: String(refresh) });
  const res = await fetch(`${BASE}/analytics/briefing?${params.toString()}`);
  if (!res.ok) throw new Error(`Briefing ${res.status}`);
  return (await res.json()) as { mode: string; headline: string; bullets: string[]; cached?: boolean };
}

export async function fetchPerformanceData(): Promise<PerformanceDataDto> {
  const res = await fetch(`${BASE}/analytics/performance`);
  if (!res.ok) throw new Error(`Perf ${res.status}`);
  return (await res.json()) as PerformanceDataDto;
}
