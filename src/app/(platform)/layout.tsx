import { SiteFrame } from "@/components/SiteFrame";

/** Sign-in, auth callbacks and signed email links: no project in the URL. */
export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return <SiteFrame slug={null}>{children}</SiteFrame>;
}
