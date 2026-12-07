import type { Metadata } from "next";
import { TermsNotice } from "@/components/TermsNotice";

export const metadata: Metadata = { title: "Terms of use" };

/** Site-wide terms of use (linked from platform pages outside any specific lab). */
export default function PlatformTermsPage() {
  return <TermsNotice base={null} />;
}
