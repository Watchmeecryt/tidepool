import brand from '@/brand.json';
import lastmod from '@/lib/lastmod.json';

// All affiliation / branding wording comes from brand.json (single source of truth).
export const BRAND = brand;
export const SITE = brand.origin;
export const OG_IMAGE = { url: '/og.png', width: 1200, height: 630, alt: `${brand.name}: ${brand.tagline} (${brand.affiliationShort})` };
export const LASTMOD = lastmod as Record<string, string>;

export const builder = { '@type': 'Person', '@id': `${SITE}/#builder`, name: brand.builderHandle, url: brand.builderUrl, sameAs: [brand.builderUrl] };
export const organization = {
  '@type': 'Organization', '@id': `${SITE}/#org`, name: brand.name, url: SITE,
  logo: `${SITE}/icon-512.png`, sameAs: [brand.xUrl], description: `${brand.name} is a ${brand.affiliationShort} project. ${brand.affiliationLong}`,
};
export const website = {
  '@type': 'WebSite', '@id': `${SITE}/#website`, name: brand.name, url: SITE, description: brand.description,
  publisher: { '@id': `${SITE}/#org` }, author: builder, inLanguage: 'en',
};
export const software = {
  '@type': ['SoftwareApplication', 'WebAPI'], '@id': `${SITE}/#app`, name: `${brand.name}: ${brand.tagline}`,
  url: SITE, description: brand.description, applicationCategory: 'DeveloperApplication',
  applicationSubCategory: 'Cross-chain swap API', operatingSystem: 'Any',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, isAccessibleForFree: true,
  documentation: `${SITE}/docs`, termsOfService: `${SITE}/docs/resources/trust-model`,
  provider: { '@id': `${SITE}/#org` }, author: builder, keywords: brand.keywords.join(', '),
  featureList: [
    'NEAR Intents testnet',
    '1Click API testnet, drop-in compatible with 1click.chaindefuser.com',
    'Confidential Intents: OutLayer TEE sealed routes, unlinked treasury payouts, viewKey privacy',
    '1Click agent API',
    'Cross-chain testnet swaps: NEAR, Base, Arbitrum, Ethereum Sepolia, Solana Devnet, Sui, Stellar, XRP Ledger, Bitcoin Testnet4, Zcash, Aurora, BSC, HyperCore',
  ],
  sameAs: [brand.xUrl, 'https://github.com/Watchmeecryt/tidepool', 'https://app.usetidepool.tech'],
  isSimilarTo: { '@type': 'WebAPI', name: '1Click API', url: 'https://1click.chaindefuser.com' },
  potentialAction: [
    { '@type': 'ReadAction', target: `${SITE}/openapi.json` },
    { '@type': 'EntryPoint', urlTemplate: `${SITE}/v0/quote`, httpMethod: 'POST', description: 'Request a 1Click testnet quote. Set confidentiality to basic for Confidential Intents.' },
  ],
};
export const ldJson = (data: unknown) => ({ __html: JSON.stringify(data).replace(/</g, '\\u003c') });
