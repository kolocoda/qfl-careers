import type { Metadata } from "next";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { RefereeFormClient } from "@/components/RefereeFormClient";
import { getRefereeQuestionnaire } from "@/services/application-ops-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Confidential Reference Request",
  robots: { index: false, follow: false },
};

export default async function ReferenceTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const info = await getRefereeQuestionnaire(token);

  return (
    <div className="min-h-screen flex flex-col">
      <PublicHeader />
      <main id="main-content" className="response-page flex-1 mx-auto w-full max-w-2xl px-4 py-12 sm:px-6">
        {!info || !info.valid ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
            <h1 className="text-2xl font-bold text-slate-900">Reference link unavailable</h1>
            <p className="mt-2 text-sm text-slate-600">
              This confidential reference link has expired, been revoked, or has already been completed.
            </p>
          </div>
        ) : (
          <RefereeFormClient
            token={token}
            refereeName={info.refereeName}
            candidateName={info.candidateName}
            roleTitle={info.roleTitle}
          />
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
