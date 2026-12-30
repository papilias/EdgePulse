import type { Lang, PredictionDto, ProviderSettings, SlateResponseDto } from "./types";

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
