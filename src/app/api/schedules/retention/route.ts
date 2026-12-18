import { handleSchedule } from "@vercel/schedules";
import { processRetentionBatch } from "@/services/privacy-service";

export const runtime = "nodejs";

// Keep expiry independent of the outbox backlog and delays in the scheduler.
export const POST = handleSchedule(async () => {
  const apply = process.env.VERCEL_ENV === "production" && process.env.APPLY_RETENTION === "true";
  const result = await processRetentionBatch(apply);
  console.info("Retention batch", result);
});
