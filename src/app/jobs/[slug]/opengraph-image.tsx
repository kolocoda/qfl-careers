import { ImageResponse } from "next/og";
import { getPublicPostingBySlug } from "@/services/jobs-service";
import { formatWatDate } from "@/lib/env";

export const runtime = "nodejs";
export const alt = "Quantum Forge Labs — Open Role";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function JobOpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const posting = await getPublicPostingBySlug(slug);

  const title = posting?.content.title || "Explore Open Roles";
  const department = posting?.content.department || "Quantum Forge Labs";
  const productLine = posting?.content.productLine || "Electronics Manufacturing";
  const location = posting?.content.location || "Enugu, Nigeria";
  const engagement = posting?.content.engagement || "Direct employment";
  const isInterest = posting?.intakeType === "interest";
  const deadline = posting?.closesAt ? `Closes ${formatWatDate(posting.closesAt)}` : "Open until filled";
  const titleFontSize = title.length > 42 ? 48 : title.length > 28 ? 56 : 64;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#0b1117",
          color: "#ffffff",
          padding: "52px 64px",
          fontFamily: "system-ui, -apple-system, sans-serif",
          position: "relative",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 8,
            background: "#ff651f",
          }}
        />

        {/* Top Bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 10,
                background: "#ff651f",
                color: "#0b1117",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 900,
                fontSize: 20,
              }}
            >
              QF
            </div>
            <span style={{ fontSize: 20, fontWeight: 800, letterSpacing: 2 }}>
              QUANTUM FORGE LABS
            </span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              borderRadius: 999,
              border: isInterest
                ? "1px solid rgba(251,191,36,0.5)"
                : "1px solid rgba(255,101,31,0.55)",
              background: isInterest
                ? "rgba(251,191,36,0.15)"
                : "rgba(255,101,31,0.16)",
              color: isInterest ? "#fcd34d" : "#ff8c52",
              padding: "8px 18px",
              fontSize: 14,
              fontWeight: 700,
              letterSpacing: 1.5,
            }}
          >
            {isInterest ? "EXPRESSION OF INTEREST" : "NOW HIRING · ENUGU, NIGERIA"}
          </div>
        </div>

        {/* Center Role Block */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 1040 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              fontSize: 18,
              fontWeight: 700,
              letterSpacing: 2,
              color: "#ff651f",
              textTransform: "uppercase",
            }}
          >
            <span>{department}</span>
            <span style={{ color: "#475569" }}>·</span>
            <span style={{ color: "#cbd5e1" }}>{productLine}</span>
          </div>

          <div
            style={{
              fontSize: titleFontSize,
              fontWeight: 900,
              lineHeight: 1.08,
              letterSpacing: -1.5,
            }}
          >
            {title}
          </div>

          {posting?.content.overview && (
            <div
              style={{
                fontSize: 21,
                color: "#cbd5e1",
                lineHeight: 1.45,
                maxWidth: 960,
              }}
            >
              {posting.content.overview.length > 155
                ? `${posting.content.overview.slice(0, 152)}...`
                : posting.content.overview}
            </div>
          )}
        </div>

        {/* Bottom Metadata + CTA */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid rgba(255,255,255,0.14)",
            paddingTop: 22,
          }}
        >
          <div style={{ display: "flex", gap: 20, fontSize: 17, color: "#94a3b8" }}>
            <span>{location}</span>
            <span>·</span>
            <span>{engagement}</span>
            <span>·</span>
            <span style={{ color: "#e2e8f0" }}>{deadline}</span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              borderRadius: 10,
              background: "#ff651f",
              color: "#0b1117",
              padding: "10px 22px",
              fontSize: 17,
              fontWeight: 800,
            }}
          >
            {isInterest ? "Register Interest" : "Apply Now"}
          </div>
        </div>
      </div>
    ),
    { ...size }
  );
}
