import type { MetadataRoute } from "next";
import { env } from "@/lib/env";

export default function robots(): MetadataRoute.Robots {
  const base = env.siteUrl().replace(/\/+$/, "");
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/llms.txt"],
        disallow: [
          "/account",
          "/api/",
          "/auth/",
          "/claim/",
          "/login",
          "/new",
          "/r/",
          "/*/admin",
          "/*/admin/",
          "/*/book",
          "/*/book/",
          "/*/me",
          "/*/team",
        ],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
