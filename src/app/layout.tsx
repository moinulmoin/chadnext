import type { Metadata } from "next";
import ConvexClientProvider from "@/components/shared/convex-provider";
import QueryProvider from "@/components/shared/query-provider";
import PostHogProvider from "@/components/shared/posthog-provider";
import ThemeProvider from "@/components/shared/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { RootProvider } from "fumadocs-ui/provider/next";
import { siteConfig } from "@/config/site";
import { fontVariables } from "@/theme/fonts";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: {
    default: siteConfig.name,
    template: `%s | ${siteConfig.name}`,
  },
  description: siteConfig.description,
  openGraph: {
    title: siteConfig.name,
    description: siteConfig.description,
    url: siteConfig.url,
    siteName: siteConfig.name,
    images: [
      {
        url: '/api/og',
        width: 1200,
        height: 630,
      },
    ],
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: siteConfig.name,
    description: siteConfig.description,
    images: ['/api/og'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <RootProvider search={{ enabled: false }}>
          <QueryProvider>
            <PostHogProvider>
              <ConvexClientProvider>
                <ThemeProvider>
                  <TooltipProvider>
                    {children}
                  </TooltipProvider>
                  <Toaster />
                </ThemeProvider>
              </ConvexClientProvider>
            </PostHogProvider>
          </QueryProvider>
        </RootProvider>
      </body>
    </html>
  );
}
