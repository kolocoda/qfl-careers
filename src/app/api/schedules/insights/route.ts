import { handleSchedule } from "@vercel/schedules";
import { runScheduledInsights } from "@/services/intelligence-service";

export const runtime = "nodejs";

export const POST = handleSchedule(async ({ scheduledAt }) => {
  if (process.env.VERCEL_ENV !== "production") return;
  const snapshot = await runScheduledInsights(scheduledAt);
  console.info("Platform insights", snapshot?.scheduleType ?? "skipped");
});
