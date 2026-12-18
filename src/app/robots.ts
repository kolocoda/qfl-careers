import type { MetadataRoute } from "next";
import { getAppEnv, getAppOrigin } from "@/lib/env";

export default function robots(): MetadataRoute.Robots {
  const origin = getAppOrigin();
  if (getAppEnv() === "preview") {
    return {
      rules: { userAgent: "*", disallow: "/" },
    };
  }
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/pro-admin", "/admin", "/api", "/received", "/reference"],
    },
    sitemap: `${origin}/sitemap.xml`,
  };
}

