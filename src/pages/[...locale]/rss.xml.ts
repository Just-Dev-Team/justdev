// Blog feed of each language: /rss.xml, /en/rss.xml, /de/rss.xml, /fr/rss.xml.
import type { APIRoute } from 'astro';
import { t, locales, localeRoot, defaultLocale, type Locale } from '../../i18n';
import { getPosts, postPath } from '../../lib/blog';

export function getStaticPaths() {
  return locales.map((locale) => ({
    params: { locale: locale === defaultLocale ? undefined : locale },
    props: { locale },
  }));
}

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const esc = (text: string) => text.replace(/[&<>"']/g, (c) => entities[c]!);

export const GET: APIRoute<{ locale: Locale }> = async ({ site, props: { locale } }) => {
  const abs = (path: string) => esc(new URL(path, site).href);
  const d = t(locale);
  const root = localeRoot(locale);

  const items = (await getPosts(locale)).map(
    (p) => `<item>
<title>${esc(p.data.title)}</title>
<link>${abs(postPath(p))}</link>
<guid>${abs(postPath(p))}</guid>
<description>${esc(p.data.description)}</description>
<pubDate>${p.data.date.toUTCString()}</pubDate>
</item>`,
  );

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>${esc(d.meta.blogTitle)}</title>
<link>${abs(`${root}blog/`)}</link>
<description>${esc(d.meta.blogDescription)}</description>
<language>${d.dateLocale}</language>
<atom:link href="${abs(`${root}rss.xml`)}" rel="self" type="application/rss+xml"/>
${items.join('\n')}
</channel>
</rss>
`;
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
};
