import { ImageResponse } from "next/og";
import { PLATFORM_NAME, PLATFORM_TAGLINE } from "@/lib/brand";

export const alt = `${PLATFORM_NAME}: ${PLATFORM_TAGLINE}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Link preview for the platform home (each project has its own under /[project]). */
export default function OpenGraphImage() {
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
          <div style={{ fontSize: 58, fontWeight: 700, color: "#4338ca" }}>Find your lab project</div>
          <div style={{ fontSize: 34, color: "#4b5563" }}>See free times and book a lab turn with the hardware you need.</div>
          <div style={{ fontSize: 30, color: "#6b7280" }}>For teams &amp; solo students — open source &amp; privacy-first.</div>
        </div>
      </div>
    ),
    size,
  );
}
