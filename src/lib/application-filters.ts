import { z } from "zod";

export const applicationFilters = z
  .object({
    intakeType: z.enum(["application", "interest"]).optional(),
    requisitionId: z.string().max(80).optional(),
    postingId: z.string().max(80).optional(),
    stage: z.string().max(40).optional(),
    tier: z.string().max(40).optional(),
    q: z.string().max(160).optional(),
    minScore: z.coerce.number().min(0).max(100).optional(),
    maxScore: z.coerce.number().min(0).max(100).optional(),
    futureContact: z.literal("yes").optional(),
    reviewerId: z.string().max(80).optional(),
    needsAttention: z.enum(["pending", "failed", "manual", "unscored", "all"]).optional(),
    sort: z.enum(["newest", "score_desc"]).optional(),
  })
  .strict();
