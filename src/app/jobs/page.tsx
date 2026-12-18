import type { Metadata } from "next";
import { Suspense } from "react";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { JobsBoardClient } from "@/components/JobsBoardClient";
import { listPublicPostings } from "@/services/jobs-service";
import { getAppOrigin } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Open Roles & Expressions of Interest",
  description:
    "Search open positions and proposed Point-of-Sale expressions of interest at Quantum Forge Labs in Enugu, Nigeria.",
};

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const typeParam = typeof sp.type === "string" ? sp.type : "application";
  const initialType = typeParam === "interest" ? "interest" : "application";

  const pageSize = 20;
  const offset = typeof sp.offset === "string" && /^\d{1,6}$/.test(sp.offset) ? Number(sp.offset) : 0;
  const initialData = await listPublicPostings({
    intakeType: initialType,
    includePaused: true,
    q: typeof sp.q === "string" ? sp.q : undefined,
    department: typeof sp.department === "string" ? sp.department : undefined,
    productLine: typeof sp.productLine === "string" ? sp.productLine : undefined,
    engagement: typeof sp.engagement === "string" ? sp.engagement : undefined,
    workArrangement: typeof sp.workArrangement === "string" ? sp.workArrangement : undefined,
    limit: pageSize,
    offset,
  });

  return (
    <div className="min-h-screen flex flex-col">
      <PublicHeader active="jobs" />

      <main id="main-content" className="flex-1 bg-white">
        <div className="page-banner">
          <div className="wrap">
            <p className="eyebrow">Enugu, Nigeria</p>
            <h1 className="page-title">{initialType === "interest" ? "POS expressions of interest" : "Open roles"}</h1>
            <p>Roles are on-site unless stated otherwise. All deadlines use West Africa Time.</p>
          </div>
        </div>
        <Suspense fallback={<div className="p-8 text-sm text-slate-500">Loading opportunities…</div>}>
          <JobsBoardClient
            key={initialType}
            offset={offset}
            pageSize={pageSize}
            initialData={initialData}
            initialType={initialType}
            appOrigin={getAppOrigin()}
          />
        </Suspense>
      </main>

      <PublicFooter />
    </div>
  );
}
