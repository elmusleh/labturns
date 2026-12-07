import type { Metadata } from "next";
import { PrivacyNotice } from "@/components/PrivacyNotice";

export const metadata: Metadata = { title: "Privacy", alternates: { canonical: "/privacy" } };

/** Site-wide privacy notice for pages outside a lab (home, sign-in, Sandbox, creating a lab). */
export default function PlatformPrivacyPage() {
  return <PrivacyNotice base={null} retention={null} />;
}
