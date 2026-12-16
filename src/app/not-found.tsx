import type { Metadata } from "next";
import Link from "next/link";
import { SiteFrame } from "@/components/SiteFrame";

export const metadata: Metadata = { title: "Not found", robots: { index: false, follow: false } };

/** Unknown URL or project code (e.g. a typo from a slide or a printed sheet): say so and point to the project list. */
export default function NotFound() {
  return (
    <SiteFrame slug={null}>
      <div className="mx-auto flex max-w-lg flex-col gap-4 py-8">
        <p className="eyebrow">Not found</p>
        <h1 className="text-3xl font-extrabold">This page or lab doesn&apos;t exist</h1>
        <p className="muted">
          Check the link for a typo, or open your lab by code on the home page. Lab links look like{" "}
          <code className="text-sm">/rob-101-f26</code>: course code, term letter and year.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link className="btn" href="/">Find your lab</Link>
        </div>
      </div>
    </SiteFrame>
  );
}
