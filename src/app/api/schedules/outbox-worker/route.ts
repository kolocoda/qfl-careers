import { handleSchedule } from "@vercel/schedules";
import { processOutboxBatch } from "@/services/worker-service";

export const runtime = "nodejs";

/**
 * Private Vercel Schedule target (no public URL, invoked only by Vercel's scheduler).
 * Drains any pending email outbox / CV screening jobs every 15 minutes as a durability backstop.
 */
export const POST = handleSchedule(async () => {
  await processOutboxBatch(30);
});
