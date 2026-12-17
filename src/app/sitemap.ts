import type { MetadataRoute } from "next";
import { getAppOrigin } from "@/lib/env";
import { listPublicPostings } from "@/services/jobs-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Sitemap includes ONLY active open employment postings + core static pages.
 * Explicitly excludes interest campaigns, vendor briefs, drafts, closed postings, forms, receipts, admin (PRD 6.2 & A03).
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = getAppOrigin();
  const openApps = await listPublicPostings({ intakeType: "application", limit: 200 });

  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${origin}/`, lastModified: new Date(), changeFrequency: "daily", priority: 1.0 },
    { url: `${origin}/jobs`, lastModified: new Date(), changeFrequency: "daily", priority: 0.9 },
    { url: `${origin}/hiring-process`, lastModified: new Date(), changeFrequency: "monthly", priority: 0.6 },
    { url: `${origin}/privacy`, lastModified: new Date(), changeFrequency: "monthly", priority: 0.4 },
  ];

  const jobRoutes: MetadataRoute.Sitemap = openApps.items.map((job) => ({
    url: `${origin}/jobs/${job.slug}`,
    lastModified: job.publishedAt ? new Date(job.publishedAt) : new Date(),
    changeFrequency: "daily",
    priority: 0.8,
  }));

  return [...staticRoutes, ...jobRoutes];
}

