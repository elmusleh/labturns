import { ImageResponse } from "next/og";
import { PLATFORM_NAME, PLATFORM_TAGLINE, projectLabel } from "@/lib/brand";
import { getProjectBySlug } from "@/lib/public";

// Per request: shows the current project label without a redeploy (only link unfurlers fetch it).
export const dynamic = "force-dynamic";

export const alt = `${PLATFORM_NAME} lab booking`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Link preview (Teams, WhatsApp, email): the platform name and the current project, e.g. "MRO-M-1 · Fall 2026/2027". */
export default async function OpenGraphImage({ params }: { params: Promise<{ project: string }> }) {
  const found = await getProjectBySlug((await params).project);
  const s = found && found.status !== "draft" ? found : null;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 80, background: "#f7f8fa", color: "#111827", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <svg width="112" height="112" viewBox="0 0 32 32">
            <rect width="32" height="32" rx="7" fill="#4338ca" />
            <path d="M11 8v15h11" fill="none" stroke="#ffffff" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="21.5" cy="10.5" r="2.8" fill="#a5b4fc" />
          </svg>
          <div style={{ fontSize: 76, fontWeight: 800, letterSpacing: -2 }}>{PLATFORM_NAME}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ fontSize: 54, fontWeight: 700, color: "#4338ca" }}>{s ? projectLabel(s) : PLATFORM_TAGLINE}</div>
          <div style={{ fontSize: 36, color: "#4b5563" }}>{s?.course_name ?? PLATFORM_TAGLINE}</div>
          <div style={{ fontSize: 30, color: "#6b7280" }}>Book a lab turn. Voluntary; walk-in is always possible.</div>
        </div>
      </div>
    ),
    size,
  );
}
