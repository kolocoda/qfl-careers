import { ImageResponse } from "next/og";

export const runtime = "nodejs";
export const alt = "Quantum Forge Labs Careers — Build Electronics in Enugu, Nigeria";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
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
          padding: "56px 64px",
          fontFamily: "system-ui, -apple-system, sans-serif",
          position: "relative",
        }}
      >
        {/* Top Industrial Orange Accent Line */}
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

        {/* Brand Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 10,
                background: "#ff651f",
                color: "#0b1117",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 900,
                fontSize: 22,
                letterSpacing: -1,
              }}
            >
              QF
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: 22, fontWeight: 800, letterSpacing: 2 }}>
                QUANTUM FORGE LABS
              </span>
              <span style={{ fontSize: 13, color: "#94a3b8", letterSpacing: 3 }}>
                CAREERS · ENUGU, NIGERIA
              </span>
            </div>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              borderRadius: 999,
              border: "1px solid rgba(255,101,31,0.5)",
              background: "rgba(255,101,31,0.14)",
              color: "#ff8c52",
              padding: "8px 18px",
              fontSize: 14,
              fontWeight: 700,
              letterSpacing: 1.5,
            }}
          >
            WE&apos;RE HIRING
          </div>
        </div>

        {/* Center Headline */}
        <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 980 }}>
          <div style={{ fontSize: 64, fontWeight: 900, lineHeight: 1.06, letterSpacing: -1.5 }}>
            Build Africa&apos;s Next-Generation Electronics Factory.
          </div>
          <div style={{ fontSize: 24, color: "#cbd5e1", lineHeight: 1.45 }}>
            SMT Manufacturing · LED Lighting · Telecom Hardware · Quality &amp; Commercial Leadership in Enugu, Nigeria.
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid rgba(255,255,255,0.14)",
            paddingTop: 24,
            fontSize: 18,
            color: "#94a3b8",
          }}
        >
          <div style={{ display: "flex", gap: 28 }}>
            <span>On-Site · Enugu Factory</span>
            <span>·</span>
            <span>NDPA 2023 Compliant</span>
            <span>·</span>
            <span>Direct Application</span>
          </div>
          <span style={{ color: "#ff651f", fontWeight: 700 }}>Explore Open Roles</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
