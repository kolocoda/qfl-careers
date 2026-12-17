import { z } from "zod";
import { isSafePublicHttpsUrl } from "./security/url-safety";

const optionalPublicHttpsUrl = z
  .string()
  .max(300)
  .optional()
  .refine(
    (val) => {
      if (!val || !val.trim()) return true;
      return isSafePublicHttpsUrl(val.trim(), { allowHttp: false });
    },
    { message: "Must be a valid public https:// URL." }
  );

export const submissionSchema = z
  .object({
    postingId: z.string().min(1).max(80),
    postingVersionId: z.string().min(1).max(80),
    attemptId: z.string().min(1).max(80),
    attemptToken: z.string().min(1).max(160),
    idempotencyKey: z.string().min(6).max(128),
    documentId: z.string().min(1).max(80).nullable().optional(),
    fullName: z.string().min(2).max(150),
    email: z.string().email().max(200),
    phone: z.string().min(7).max(40),
    city: z.string().min(2).max(100),
    country: z.string().min(2).max(100),
    availability: z
      .object({
        startDate: z.string().min(1).max(80),
        canWorkOnSiteEnugu: z.enum(["yes", "relocating", "uncertain", "no"]),
        canTravelOrShift: z.enum(["yes", "uncertain", "no"]).optional(),
        relocationNote: z.string().max(500).optional(),
      })
      .strict(),
    shortNote: z.string().min(20).max(4000),
    coverLetter: z.string().max(6000).optional(),
    links: z
      .object({
        linkedin: optionalPublicHttpsUrl,
        github: optionalPublicHttpsUrl,
        portfolio: optionalPublicHttpsUrl,
        other: optionalPublicHttpsUrl,
      })
      .strict()
      .optional(),
    answers: z.record(z.string().max(80), z.union([z.string().max(4000), z.number(), z.array(z.string().max(300)).max(30)])).default({}),
    referees: z
      .array(
        z
          .object({
            name: z.string().max(120),
            relationship: z.string().max(120),
            email: z.string().email().max(200),
            link: optionalPublicHttpsUrl,
            permissionGranted: z.boolean().optional(),
          })
          .strict()
      )
      .max(3)
      .optional(),
    noticeVersion: z.string().min(1).max(60).default("2026-12-15-v1"),
    noticeAcknowledged: z.boolean(),
    provisionalAcknowledged: z.boolean().optional(),
    aiOptOut: z.boolean().optional(),
    futureContactConsent: z.boolean().optional(),
    sourceAttribution: z
      .object({
        utmSource: z.string().max(80).optional(),
        utmMedium: z.string().max(80).optional(),
        utmCampaign: z.string().max(80).optional(),
        referrer: z.string().max(200).optional(),
      })
      .strict()
      .optional(),
    interestInviteToken: z.string().max(128).optional(),
    // Anti-bot fields (Phase 3/6): honeypot must remain empty; optional Turnstile token & timing
    website: z.string().max(200).optional(),
    turnstileToken: z.string().max(2048).optional(),
    formStartedAtMs: z.number().int().positive().optional(),
  })
  .strict();
