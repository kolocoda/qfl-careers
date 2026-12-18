import { handleSchedule } from "@vercel/schedules";
import { processOutboxBatch } from "@/services/worker-service";

export const runtime = "nodejs";

/**
 * Private Vercel Schedule target (no public URL, invoked only by Vercel's scheduler).
 * Retries pending email and screening jobs every 15 minutes.
 */
export const POST = handleSchedule(async () => {
  await processOutboxBatch(30);
});
