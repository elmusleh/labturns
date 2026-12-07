import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Archivo, Source_Sans_3 } from "next/font/google";
import { BackToTop } from "@/components/BackToTop";
import { VercelAnalytics } from "@/components/VercelAnalytics";
import { PLATFORM_NAME, PLATFORM_TAGLINE } from "@/lib/brand";
import { env } from "@/lib/env";
import { getPublicSettings } from "@/lib/public";
import "./globals.css";

const display = Archivo({ variable: "--font-display-face", subsets: ["latin"], weight: ["600", "800"] });
const body = Source_Sans_3({ variable: "--font-body", subsets: ["latin"] });

export async function generateMetadata(): Promise<Metadata> {
  const s = await getPublicSettings();
  const description = s?.course_name
    ? `Book a lab turn for ${s.course_name}${s.term_label ? ` · ${s.term_label}` : ""}.`
    : `${PLATFORM_TAGLINE}.`;
  return {
    // Absolute URLs for the link-preview image and canonical links.
    metadataBase: new URL(env.siteUrl()),
    title: { default: PLATFORM_NAME, template: `%s · ${PLATFORM_NAME}` },
    description,
    applicationName: PLATFORM_NAME,
    openGraph: { title: PLATFORM_NAME, siteName: PLATFORM_NAME, description, type: "website" },
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#151720" },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const saved = (await cookies()).get("labturns_theme")?.value;
  const dataTheme = saved === "light" || saved === "dark" ? saved : undefined;
  return (
    <html lang="en" data-theme={dataTheme} className={`${display.variable} ${body.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans text-[17px] leading-relaxed">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-40 focus:bg-surface focus:p-2">
          Skip to content
        </a>
        {children}
        <BackToTop />
        {process.env.VERCEL === "1" && <VercelAnalytics />}
      </body>
    </html>
  );
}
