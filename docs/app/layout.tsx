import localFont from 'next/font/local';
import type { Metadata, Viewport } from 'next';
import { Provider } from '@/components/provider';
import { HackathonBanner } from '@/components/hackathon-banner';
import { BRAND, OG_IMAGE, SITE } from '@/lib/seo';
import './global.css';

// Geist + Geist Mono (OFL), the same faces NEAR Private OTC uses.
const inter = localFont({ src: './fonts/Geist-Variable.woff2', variable: '--font-sans', weight: '100 900', display: 'swap' });
const display = localFont({ src: './fonts/Geist-Variable.woff2', variable: '--font-display', weight: '100 900', display: 'swap', preload: false });
const mono = localFont({ src: './fonts/GeistMono-Variable.woff2', variable: '--font-mono', weight: '100 900', display: 'swap' });

const defaultTitle = BRAND.homeTitle;

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { template: `%s · ${BRAND.name}`, default: defaultTitle },
  // Short, SERP-length text; the long BRAND.description stays in llms.txt and JSON-LD.
  description: BRAND.metaDescription,
  keywords: BRAND.keywords,
  applicationName: BRAND.name,
  authors: [{ name: BRAND.builderHandle, url: BRAND.builderUrl }],
  alternates: { canonical: '/' },
  manifest: '/site.webmanifest',
  icons: {
    icon: [{ url: '/favicon.ico', sizes: '32x32' }, { url: '/favicon.svg', type: 'image/svg+xml' }, { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' }, { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' }],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  openGraph: { type: 'website', siteName: BRAND.name, title: defaultTitle, description: BRAND.metaDescription, url: '/', locale: 'en_US', images: [OG_IMAGE] },
  twitter: { card: 'summary_large_image', site: BRAND.xHandle, creator: BRAND.xHandle, title: defaultTitle, description: BRAND.metaDescription, images: [OG_IMAGE.url] },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 } },
  other: { 'llms-txt': `${SITE}/llms.txt` },
};

export const viewport: Viewport = {
  // Default chrome to light; the in-page theme toggle still switches the document class.
  themeColor: BRAND.themeColorLight,
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable} ${display.variable} ${inter.className}`} suppressHydrationWarning>
      <head>
        <link rel="alternate" type="text/plain" title="llms.txt" href="/llms.txt" />
        <link rel="alternate" type="application/json" title="OpenAPI" href="/openapi.json" />
      </head>
      <body className="flex flex-col min-h-screen">
        <HackathonBanner />
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
