import type { Metadata } from "next";
import "./globals.css";
import { themeScript } from "@/lib/theme";
import { getAppEnv, getAppOrigin } from "@/lib/env";

const origin = getAppOrigin();
const isPreview = getAppEnv() === "preview";

export const metadata: Metadata = {
  metadataBase: new URL(origin),
  title: {
    default: "Quantum Forge Labs Careers — Build Electronics in Enugu",
    template: "%s | QFL Careers",
  },
  description:
    "Join Quantum Forge Labs in Enugu, Nigeria. Explore careers across SMT electronics manufacturing, LED lighting, telecom engineering, quality assurance and commercial teams.",
  robots: isPreview ? { index: false, follow: false } : { index: true, follow: true },
  openGraph: {
    title: "Quantum Forge Labs Careers — Build Electronics in Enugu",
    description:
      "Join Quantum Forge Labs in Enugu, Nigeria. Explore careers across SMT electronics manufacturing, LED lighting, telecom engineering, quality assurance and commercial leadership.",
    url: origin,
    siteName: "Quantum Forge Labs Careers",
    locale: "en_NG",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Quantum Forge Labs Careers — Build Electronics in Enugu",
    description:
      "Explore careers across SMT electronics manufacturing, LED lighting, telecom hardware, quality assurance and commercial leadership in Enugu, Nigeria.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen flex flex-col bg-slate-50 text-slate-900 antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-orange-600 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:outline-none focus:ring-2 focus:ring-white"
        >
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
