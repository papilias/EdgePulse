/* eslint-disable @typescript-eslint/no-explicit-any */
import { runWeeklyCalibration } from "../_lib/learning.js";

export default async function handler(req: any, res: any) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = String(req.headers?.authorization ?? "");
    if (auth !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ ok: false, error: "Unauthorized" });
    }
  }
  const result = await runWeeklyCalibration();
  return res.status(200).json(result);
}
