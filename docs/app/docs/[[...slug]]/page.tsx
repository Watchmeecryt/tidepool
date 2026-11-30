import { source } from '@/lib/source';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from 'fumadocs-ui/layouts/docs/page';
import { notFound } from 'next/navigation';
import { getMDXComponents } from '@/components/mdx';
import type { Metadata } from 'next';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { getPageImageUrl, getPageMarkdownUrl, gitConfig } from '@/lib/shared';
import { BRAND, LASTMOD, SITE, ldJson } from '@/lib/seo';

const SUFFIX = ` Part of ${BRAND.name}, the ${BRAND.affiliationShort} 1Click API testnet sandbox for NEAR Intents.`;
const describe = (d?: string) => { const base = d || BRAND.description; return base.length < 110 ? `${/[.!?]$/.test(base) ? base : `${base}.`}${SUFFIX}` : base; };

export default async function Page(props: PageProps<'/docs/[[...slug]]'>) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const MDX = page.data.body;
  const markdownUrl = getPageMarkdownUrl(page).url;
  const faq = page.slugs.join('/') === 'resources/faq' ? faqLd(await page.data.getText('raw')) : null;

  return (
    <DocsPage toc={page.data.toc} full={page.data.full}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
      <div className="flex flex-row gap-2 items-center border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/content/docs/${page.path}`}
        />
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={ldJson(jsonLd(page))} />
      {faq && <script type="application/ld+json" dangerouslySetInnerHTML={ldJson(faq)} />}
      <DocsBody>
        <MDX
          components={getMDXComponents({
            // this allows you to link to other pages with relative file paths
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
      <p className="mt-10 border-t pt-4 text-xs text-fd-muted-foreground">{BRAND.affiliation}. {BRAND.affiliationLong} Testnet only; test tokens have no value. Built by <a href={BRAND.builderUrl} target="_blank" rel="noopener" className="font-medium underline underline-offset-2">{BRAND.builderHandle}</a>.</p>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

// FAQPage structured data built from the <Accordion title="Q">A</Accordion> pairs in resources/faq.mdx.
const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*_]/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
function faqLd(raw: string) {
  const items = [...raw.matchAll(/<Accordion title="([^"]+)">([\s\S]*?)<\/Accordion>/g)];
  if (!items.length) return null;
  return {
    '@context': 'https://schema.org', '@type': 'FAQPage', '@id': `${SITE}/docs/resources/faq#faq`,
    mainEntity: items.map(([, q, a]) => ({ '@type': 'Question', name: plain(q), acceptedAnswer: { '@type': 'Answer', text: plain(a) } })),
  };
}

function jsonLd(page: NonNullable<ReturnType<typeof source.getPage>>) {
  const url = `${SITE}${page.url}`;
  const crumbs = [{ name: BRAND.name, url: `${SITE}/` }, { name: 'Docs', url: `${SITE}/docs` }];
  if (page.slugs.length) crumbs.push({ name: page.data.title, url });
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.url })) },
      { '@type': 'TechArticle', headline: page.data.title, description: describe(page.data.description), url, mainEntityOfPage: url,
        image: `${SITE}${getPageImageUrl(page).url}`, dateModified: LASTMOD[page.slugs.join('/')] || undefined, inLanguage: 'en',
        about: ['NEAR Intents testnet', '1Click API testnet', 'Confidential Intents', '1Click agent API'], isPartOf: { '@type': 'WebSite', '@id': `${SITE}/#website`, name: BRAND.name, url: SITE },
        publisher: { '@type': 'Organization', '@id': `${SITE}/#org`, name: BRAND.name, url: SITE, description: BRAND.affiliationLong, sameAs: [BRAND.xUrl] } },
    ],
  };
}

export async function generateMetadata(props: PageProps<'/docs/[[...slug]]'>): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();
  const description = describe(page.data.description);
  // seoTitle (frontmatter) wins; the root layout template appends " · Tidepool".
  const title = page.data.seoTitle ?? (page.slugs.length ? page.data.title : 'Docs: NEAR Intents 1Click sandbox, a testnet-compatible 1Click API');
  const full = `${title} · ${BRAND.name}`;
  const image = { url: `${SITE}${getPageImageUrl(page).url}`, width: 1200, height: 630, alt: `${page.data.title}: ${BRAND.name}` };
  return {
    title, description,
    alternates: { canonical: page.url },
    openGraph: { type: 'article', siteName: BRAND.name, title: full, description, url: page.url, images: [image] },
    twitter: { card: 'summary_large_image', site: BRAND.xHandle, creator: BRAND.xHandle, title: full, description, images: [image.url] },
  };
}
