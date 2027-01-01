/* eslint-disable @typescript-eslint/no-explicit-any */
export default async function handler(req: any, res: any) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = String(req.headers?.authorization ?? "");
    if (auth !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ ok: false, error: "Unauthorized" });
    }
  }

  const host = req.headers?.host;
  const proto = req.headers?.["x-forwarded-proto"] ?? "https";
  if (!host) return res.status(400).json({ ok: false, error: "Missing host header" });

  const todayAthens = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Athens",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());

  const url = `${proto}://${host}/api/matches?date=${todayAthens}&live=true&fallback=false&lang=el`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(25000) });
    return res.status(r.ok ? 200 : 502).json({
      ok: r.ok,
      date: todayAthens,
      status: r.status,
      syncedAt: new Date().toISOString()
    });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message ?? "Sync failed") });
  }
}
