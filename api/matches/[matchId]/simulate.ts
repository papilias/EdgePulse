/* eslint-disable @typescript-eslint/no-explicit-any */
import { getSql } from "../../_lib/db.js";
import { computePrediction } from "../../_lib/predict.js";

export async function POST(request: Request) {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const matchId = decodeURIComponent(parts[parts.length - 2] ?? "");
  const dateStr = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);

  let body: any = {};
  try {
    body = await request.json();
  } catch {
    return Response.json({ title: "Invalid JSON body" }, { status: 400 });
  }

  const lang = body.lang === "en" ? "en" : "el";
  const formWeight = Math.max(0, Math.min(100, Number(body.formWeight ?? 65)));
  const homeAdv = Math.max(1, Math.min(1.25, Number(body.homeAdv ?? 1.12)));
  const refWeight = Math.max(0, Math.min(150, Number(body.refWeight ?? 100)));

  const sql = getSql();
  if (!sql) return Response.json({ title: "Database not configured" }, { status: 503 });

  try {
    const cacheKey = `slate:${dateStr}:${lang}:0:1`;
    const rows = await sql`SELECT "PayloadJson" FROM daily_slates WHERE "CacheKey" = ${cacheKey} LIMIT 1`;
    if (rows.length === 0) return Response.json({ title: "Slate not found" }, { status: 404 });
    const slate = JSON.parse(rows[0].PayloadJson);
    const item = slate.items?.find((x: any) => x.match?.id === matchId);
    if (!item) return Response.json({ title: "Match not found" }, { status: 404 });

    return Response.json(computePrediction(item.match, formWeight, homeAdv, refWeight, lang));
  } catch (err) {
    console.error("Simulate error:", err);
    return Response.json({ title: "Simulate failed" }, { status: 500 });
  }
}
