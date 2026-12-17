import { z } from "zod";

export const submissionSchema = z.object({
  postingId: z.string().min(1),
  postingVersionId: z.string().min(1),
  attemptId: z.string().min(1),
  attemptToken: z.string().min(1),
  idempotencyKey: z.string().min(6).max(128),
  documentId: z.string().min(1).nullable().optional(),
  fullName: z.string().min(2).max(150),
  email: z.string().email().max(200),
  phone: z.string().min(7).max(40),
  city: z.string().min(2).max(100),
  country: z.string().min(2).max(100),
  availability: z.object({
    startDate: z.string().min(1).max(80),
    canWorkOnSiteEnugu: z.enum(["yes", "relocating", "uncertain", "no"]),
    canTravelOrShift: z.enum(["yes", "uncertain", "no"]).optional(),
    relocationNote: z.string().max(500).optional(),
  }),
  shortNote: z.string().min(20).max(4000),
  coverLetter: z.string().max(6000).optional(),
  links: z
    .object({
      linkedin: z.string().max(300).optional(),
      github: z.string().max(300).optional(),
      portfolio: z.string().max(300).optional(),
      other: z.string().max(300).optional(),
    })
    .optional(),
  answers: z.record(z.union([z.string(), z.number(), z.array(z.string())])).default({}),
  referees: z
    .array(
      z.object({
        name: z.string().max(120),
        relationship: z.string().max(120),
        email: z.string().email().max(200),
        link: z.string().max(300).optional(),
        permissionGranted: z.boolean().optional(),
      })
    )
    .max(3)
    .optional(),
  noticeVersion: z.string().min(1).default("2026-12-15-v1"),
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
    .optional(),
  interestInviteToken: z.string().max(128).optional(),
});

