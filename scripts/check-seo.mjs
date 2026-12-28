// SEO checks for the built site.
//   npm run check:seo                 checks dist/
//   npm run check:seo -- <directory>  checks another build directory
//   npm run check:seo -- --live       checks https://justdev.pl, status codes included
// Exits with 1 when any check fails; warnings do not change the exit code.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';

const SITE = 'https://justdev.pl';
const HOST = new URL(SITE).hostname;

// Written out on purpose instead of imported: other sites refer to these identifiers.
const ORG_ID = 'https://justdev.pl/#organization';
const PRODUCT_ID = 'https://trener.justdev.pl/#app';
const PRODUCT_URLS = {
  pl: 'https://trener.justdev.pl/',
  en: 'https://trener.justdev.pl/en',
  de: 'https://trener.justdev.pl/en',
  fr: 'https://trener.justdev.pl/en',
};
const JSONLD_HOSTS = [HOST, 'trener.justdev.pl', 'kjug.justdev.pl'];

const HOMES = { pl: '/', en: '/en/', de: '/de/', fr: '/fr/' };
// Pages whose language does not follow from their path.
const PAGE_LANG = { '/privacy-policy-garmin-connect-iq-apps.html': 'en' };

const HOME_TYPES = ['WebSite', 'ProfessionalService', 'Person', 'WebApplication', 'WebPage', 'FAQPage'];
const BLOG_TYPES = ['Blog', 'BreadcrumbList'];
const POST_TYPES = ['BlogPosting', 'Person', 'Organization', 'BreadcrumbList'];

const MISSING_PATH = '/check-seo-no-such-page/';
const MAX_URLS = 2000;
const RETRY_DELAY_MS = 3000;

const errors = [];
const warnings = [];
const fail = (where, message) => errors.push(`${where}: ${message}`);
const warn = (where, message) => warnings.push(`${where}: ${message}`);

// ---------------------------------------------------------------- sources
// A source answers get(path) with { status, location, noindexHeader, isHtml, body }
// and list() with the pages it knows about without following links.

async function distSource(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = new Set(
    entries
      .filter((e) => !e.isDirectory())
      .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/')),
  );
  const read = async (file, status = 200) => ({
    status,
    isHtml: file.endsWith('.html'),
    body: await readFile(path.join(dir, file), 'utf8'),
  });

  return {
    name: dir,
    list: () =>
      [...files]
        .filter((f) => f.endsWith('.html') && f !== '404.html')
        // Percent-encoded like the addresses in canonical links and the sitemap.
        .map((f) => encodeURI(`/${f.replace(/(^|\/)index\.html$/, '$1')}`)),
    // Mirrors GitHub Pages: /dir redirects to /dir/, /page also serves page.html.
    async get(url) {
      const file = decodeURIComponent(url.split('?')[0]).slice(1);
      if (file === '' || file.endsWith('/')) {
        if (files.has(`${file}index.html`)) return read(`${file}index.html`);
      } else {
        if (files.has(file)) return read(file);
        if (files.has(`${file}.html`)) return read(`${file}.html`);
        if (files.has(`${file}/index.html`)) return { status: 301, location: `/${file}/`, isHtml: false, body: '' };
      }
      return files.has('404.html') ? read('404.html', 404) : { status: 404, isHtml: false, body: '' };
    },
  };
}

/** Network errors, 429 and 5xx are retried after a pause, so a short outage does not fail the check. */
async function request(url, redirect = 'manual') {
  for (let attempt = 1; ; attempt++) {
    if (attempt > 1) await setTimeout((attempt - 1) * RETRY_DELAY_MS);
    try {
      const res = await fetch(url, {
        redirect,
        headers: { 'User-Agent': 'check-seo/1.0' },
        signal: AbortSignal.timeout(20_000),
      });
      const body = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < 3) continue;
      return {
        status: res.status,
        location: res.headers.get('location') ?? undefined,
        noindexHeader: /noindex|none/i.test(res.headers.get('x-robots-tag') ?? ''),
        isHtml: (res.headers.get('content-type') ?? '').includes('text/html'),
        body,
      };
    } catch (e) {
      if (attempt === 3) throw new Error(e.cause?.message || e.cause?.code || e.message);
    }
  }
}

const liveSource = () => ({
  name: SITE,
  behindCloudflare: true,
  list: () => [],
  get: (url) => request(SITE + url),
});

// ---------------------------------------------------------------- parsing

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decode = (s) =>
  s.replace(/&(?:#x([\da-f]+)|#(\d+)|([a-z]+));/gi, (all, hex, dec, name) => {
    if (name) return ENTITIES[name] ?? all;
    return String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10));
  });

function attributes(source) {
  const attrs = {};
  for (const m of source.matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    attrs[m[1].toLowerCase()] ??= decode(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

/** Flat list of start tags; comments are skipped and raw-text elements carry their text. */
function parseHtml(html) {
  const tags = [];
  let inHead = true;
  const attr = `((?:"[^"]*"|'[^']*'|[^'">])*)`;
  const token = new RegExp(
    `<!--[\\s\\S]*?-->|<(script|style|title)\\b${attr}>([\\s\\S]*?)</\\1\\s*>|<([a-z][\\w:-]*)${attr}>|</head\\s*>`,
    'gi',
  );
  for (const m of html.matchAll(token)) {
    if (m[0].startsWith('<!--')) continue;
    const name = (m[1] ?? m[4])?.toLowerCase();
    if (!name || name === 'body') inHead = false;
    if (name) tags.push({ name, attrs: attributes(m[2] ?? m[5] ?? ''), text: m[3] ?? '', inHead });
  }
  return tags;
}

/** Minimal well-formedness check; returns the root element or throws. */
function parseXml(xml) {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(xml)) throw new Error('control character not allowed in XML');
  const root = { name: '', children: [], text: '' };
  const stack = [root];
  const badRef = (s) => s.match(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)[^\s<]{0,12}/i)?.[0];
  const token =
    /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/gy;
  let end = 0;
  for (const m of xml.matchAll(token)) {
    end = m.index + m[0].length;
    const top = stack.at(-1);
    const [all, cdata, close, open, attrSource, selfClosing, text] = m;
    if (all.startsWith('<?xml ') && m.index !== 0) throw new Error('XML declaration is not at the start');
    if (cdata !== undefined) top.text += cdata;
    else if (close) {
      if (top === root || top.name !== close) throw new Error(`</${close}> does not close <${top.name}>`);
      stack.pop();
    } else if (open) {
      if (top === root && root.children.length) throw new Error('more than one root element');
      if (badRef(attrSource)) throw new Error(`unescaped "${badRef(attrSource)}" in <${open}>`);
      const attrs = {};
      for (const [, key, a, b] of attrSource.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        if (key in attrs) throw new Error(`duplicate attribute ${key} in <${open}>`);
        attrs[key] = decode(a ?? b);
      }
      const node = { name: open, attrs, children: [], text: '' };
      top.children.push(node);
      const scope = [...stack, node];
      for (const name of [open, ...Object.keys(attrs)]) {
        const prefix = name.includes(':') ? name.split(':')[0] : undefined;
        if (prefix && !['xml', 'xmlns'].includes(prefix) && !scope.some((n) => n.attrs?.[`xmlns:${prefix}`])) {
          throw new Error(`undeclared namespace prefix ${prefix}`);
        }
      }
      if (!selfClosing) stack.push(node);
    } else if (text) {
      if (top === root && text.trim()) throw new Error('text outside the root element');
      if (badRef(text)) throw new Error(`unescaped "${badRef(text)}"`);
      top.text += decode(text);
    }
  }
  if (end !== xml.length) throw new Error(`invalid markup at "${xml.slice(end, end + 40)}"`);
  if (stack.length > 1) throw new Error(`<${stack.at(-1).name}> is not closed`);
  if (!root.children.length) throw new Error('no root element');
  return root.children[0];
}

const kids = (node, name) => node.children.filter((c) => c.name === name);
const childText = (node, name) => kids(node, name)[0]?.text.trim() ?? '';

// ---------------------------------------------------------------- pages

const langOf = (url) => PAGE_LANG[url] ?? url.match(/^\/(en|de|fr)\//)?.[1] ?? 'pl';
const isWebUrl = (s) => typeof s === 'string' && /^https?:\/\//i.test(s);

/** Path of a link on this site, null for links that are external or not valid. */
function internalPath(href, base) {
  let url;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || ![HOST, `www.${HOST}`].includes(url.hostname)) return null;
  return { path: url.pathname + url.search, canonicalOrigin: url.origin === SITE };
}

function walk(value, visit, key = '') {
  if (Array.isArray(value)) value.forEach((v) => walk(v, visit, key));
  else if (value && typeof value === 'object') {
    visit(value, key);
    Object.entries(value).forEach(([k, v]) => walk(v, visit, k));
  }
}

function readPage(url, res) {
  const tags = parseHtml(res.body);
  const named = (name) => tags.filter((t) => t.name === name);
  const rel = (value) => named('link').filter((t) => (t.attrs.rel ?? '').toLowerCase().split(/\s+/).includes(value));
  const meta = (name) => named('meta').filter((t) => t.attrs.name?.toLowerCase() === name);

  const links = [];
  for (const { name, attrs } of tags) {
    if (['a', 'link'].includes(name)) links.push(attrs.href);
    if (['script', 'img', 'source', 'iframe'].includes(name)) links.push(attrs.src);
    if (attrs.srcset) links.push(...attrs.srcset.split(',').map((s) => s.trim().split(/\s+/)[0]));
    if (name === 'meta' && attrs.property === 'og:image') links.push(attrs.content);
  }

  const jsonLd = [];
  const jsonLdErrors = [];
  for (const t of named('script').filter((s) => s.attrs.type?.toLowerCase() === 'application/ld+json')) {
    try {
      const data = JSON.parse(t.text);
      jsonLd.push(data);
      walk(data, (node) => {
        for (const v of Object.values(node).flat()) if (isWebUrl(v)) links.push(v);
      });
    } catch (e) {
      jsonLdErrors.push(e.message);
    }
  }

  return {
    url,
    titles: named('title').filter((t) => t.inHead).map((t) => decode(t.text).trim()),
    descriptions: meta('description').map((t) => (t.attrs.content ?? '').trim()),
    canonicals: rel('canonical').map((t) => t.attrs.href),
    h1: named('h1').length,
    lang: named('html')[0]?.attrs.lang,
    noindex:
      Boolean(res.noindexHeader) ||
      [...meta('robots'), ...meta('googlebot')].some((t) => /\b(noindex|none)\b/i.test(t.attrs.content ?? '')),
    hreflang: rel('alternate')
      .filter((t) => 'hreflang' in t.attrs)
      .map((t) => [t.attrs.hreflang, t.attrs.href]),
    feeds: rel('alternate')
      .filter((t) => t.attrs.type === 'application/rss+xml')
      .map((t) => t.attrs.href),
    jsonLd,
    jsonLdErrors,
    links: links.filter(Boolean),
  };
}

function checkBasics(page) {
  const { url, titles, descriptions, canonicals, h1, lang } = page;
  if (titles.length !== 1 || !titles[0]) fail(url, `expected one non-empty <title>, found ${titles.length}`);
  if (descriptions.length !== 1 || !descriptions[0]) {
    fail(url, `expected one non-empty meta description, found ${descriptions.length}`);
  }
  if (h1 !== 1) fail(url, `expected one <h1>, found ${h1}`);
  if (lang !== langOf(url)) fail(url, `<html lang> is "${lang}", expected "${langOf(url)}"`);
  if (page.noindex) return;
  if (canonicals.length !== 1) fail(url, `expected one canonical, found ${canonicals.length}`);
  else if (canonicals[0] !== SITE + url) fail(url, `canonical is ${canonicals[0]}, expected ${SITE + url}`);
}

function checkHreflang(page, pages, sitemap) {
  const { url } = page;
  const own = new Map(page.hreflang);
  if (own.size !== page.hreflang.length) fail(url, 'the same hreflang is declared more than once');
  if (Object.values(HOMES).includes(url)) {
    for (const lang of [...Object.keys(HOMES), 'x-default']) {
      if (!own.has(lang)) fail(url, `hreflang "${lang}" is missing`);
    }
  }
  const listed = sitemap.get(url);
  if (listed) {
    const flat = (map) => [...map].map((e) => e.join(' ')).sort().join(', ');
    if (flat(own) !== flat(listed)) fail(url, `hreflang on the page (${flat(own)}) differs from the sitemap (${flat(listed)})`);
  }
  if (!own.size) return;
  if (own.get(langOf(url)) !== SITE + url) fail(url, `hreflang "${langOf(url)}" does not point at the page itself`);
  if (!own.has('x-default')) fail(url, 'hreflang "x-default" is missing');
  for (const [lang, href] of own) {
    const target = href?.startsWith(`${SITE}/`) ? pages.get(href.slice(SITE.length)) : undefined;
    if (!target) fail(url, `hreflang "${lang}" points at ${href}, which is not a page of this site`);
    else if (target.noindex) fail(url, `hreflang "${lang}" points at ${href}, which is noindex`);
    else if (lang !== 'x-default' && target.lang !== lang) {
      fail(url, `hreflang "${lang}" points at ${href}, whose language is "${target.lang}"`);
    } else if (!target.hreflang.some(([l, h]) => l === langOf(url) && h === SITE + url)) {
      fail(url, `hreflang "${lang}" points at ${href}, which does not link back`);
    }
  }
}

function checkJsonLd(page) {
  const { url } = page;
  for (const message of page.jsonLdErrors) fail(url, `JSON-LD is not valid JSON: ${message}`);

  let expected = [];
  if (Object.values(HOMES).includes(url)) expected = HOME_TYPES;
  else if (/^\/(?:(?:en|de|fr)\/)?blog\/$/.test(url)) expected = BLOG_TYPES;
  else if (/^\/(?:(?:en|de|fr)\/)?blog\/[^/]+\/$/.test(url)) expected = POST_TYPES;
  if (!page.jsonLd.length) {
    if (expected.length && !page.jsonLdErrors.length) fail(url, 'no JSON-LD block');
    return;
  }

  const types = new Set();
  const check = (key, actual, wanted) => {
    if (actual !== wanted) fail(url, `JSON-LD ${key} is ${actual}, expected ${wanted}`);
  };
  for (const block of page.jsonLd) {
    if (!/^https:\/\/schema\.org\/?$/.test(block?.['@context'])) fail(url, 'JSON-LD @context is not https://schema.org');
    for (const node of [block?.['@graph'] ?? block].flat()) {
      const nodeTypes = [node?.['@type'] ?? []].flat();
      nodeTypes.forEach((t) => types.add(t));
      const is = (...names) => nodeTypes.some((t) => names.includes(t));
      if (is('Organization', 'ProfessionalService')) check('organization @id', node['@id'], ORG_ID);
      if (is('WebApplication')) {
        check('product @id', node['@id'], PRODUCT_ID);
        check('product url', node.url, PRODUCT_URLS[langOf(url)]);
      }
      if (is('WebPage', 'Blog', 'BlogPosting')) check(`${nodeTypes[0]} url`, node.url, SITE + url);
    }
    walk(block, (node, key) => {
      if (['publisher', 'creator', 'provider', 'worksFor'].includes(key)) check(`${key} @id`, node['@id'], ORG_ID);
      if (key === 'mentions') check('mentions @id', node['@id'], PRODUCT_ID);
      for (const k of ['@id', 'url', 'item', 'logo', 'image', 'mainEntityOfPage']) {
        if (typeof node[k] !== 'string') continue;
        const target = URL.canParse(node[k]) ? new URL(node[k]) : undefined;
        if (target?.protocol !== 'https:' || !JSONLD_HOSTS.includes(target.hostname)) {
          fail(url, `JSON-LD ${k} "${node[k]}" is not an https address on ${JSONLD_HOSTS.join(', ')}`);
        }
      }
    });
  }
  for (const type of expected) if (!types.has(type)) fail(url, `JSON-LD type ${type} is missing`);
}

// ---------------------------------------------------------------- sitemap, feeds, robots.txt

/** Sitemap entries as path → hreflang map. */
function readSitemap(res) {
  const where = '/sitemap.xml';
  const entries = new Map();
  if (res.status !== 200) {
    fail(where, `status ${res.status}, expected 200`);
    return entries;
  }
  let root;
  try {
    root = parseXml(res.body);
  } catch (e) {
    fail(where, `not valid XML: ${e.message}`);
    return entries;
  }
  if (root.name !== 'urlset') fail(where, `root element is <${root.name}>, expected <urlset>`);
  for (const node of kids(root, 'url')) {
    const loc = childText(node, 'loc');
    if (!loc.startsWith(`${SITE}/`)) {
      fail(where, `"${loc}" is not an address on ${SITE}`);
      continue;
    }
    const url = loc.slice(SITE.length);
    if (entries.has(url)) fail(where, `${url} is listed more than once`);
    const lastmod = childText(node, 'lastmod');
    if (!/^\d{4}-\d{2}-\d{2}/.test(lastmod) || Number.isNaN(Date.parse(lastmod))) {
      fail(where, `${url} has an invalid lastmod "${lastmod}"`);
    }
    entries.set(url, new Map(kids(node, 'xhtml:link').map((l) => [l.attrs.hreflang, l.attrs.href])));
  }
  if (!entries.size) fail(where, 'no pages listed');
  return entries;
}

// RFC 822, e.g. "Tue, 29 Sep 2026 00:00:00 GMT".
const RSS_DATE = /^(?:[A-Z][a-z]{2}, )?\d{1,2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}(?::\d{2})? (?:GMT|UT|[+-]\d{4})$/;

function checkFeed(lang, res, pages) {
  const where = `${HOMES[lang]}rss.xml`;
  if (res.status !== 200) return fail(where, `status ${res.status}, expected 200`);
  let root;
  try {
    root = parseXml(res.body);
  } catch (e) {
    return fail(where, `not valid XML: ${e.message}`);
  }
  const channel = kids(root, 'channel')[0];
  if (root.name !== 'rss' || root.attrs.version !== '2.0' || !channel) return fail(where, 'not an RSS 2.0 document');
  for (const name of ['title', 'link', 'description']) {
    if (!childText(channel, name)) fail(where, `channel has no <${name}>`);
  }
  const items = kids(channel, 'item');
  if (!items.length) fail(where, 'no items');
  for (const item of items) {
    const link = childText(item, 'link');
    const page = link.startsWith(`${SITE}/`) ? pages.get(link.slice(SITE.length)) : undefined;
    if (!page) fail(where, `item link ${link} is not a page of this site`);
    else if (page.lang !== lang) fail(where, `item link ${link} is not in "${lang}"`);
    if (!childText(item, 'title')) fail(where, `item ${link} has no title`);
    const pubDate = childText(item, 'pubDate');
    if (!RSS_DATE.test(pubDate) || Number.isNaN(Date.parse(pubDate))) {
      fail(where, `item ${link} has an invalid pubDate "${pubDate}"`);
    }
  }
}

function checkRobots(res, urls) {
  const where = '/robots.txt';
  if (res.status !== 200) return fail(where, `status ${res.status}, expected 200`);
  const groups = [];
  const sitemaps = [];
  let group;
  for (const line of res.body.split(/\r?\n/)) {
    const m = line.replace(/#.*/, '').match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (!m) continue;
    const [key, value] = [m[1].toLowerCase(), m[2]];
    if (key === 'sitemap') sitemaps.push(value);
    else if (key === 'user-agent') {
      if (!group || group.rules.length) groups.push((group = { agents: [], rules: [] }));
      group.agents.push(value);
    } else if (['allow', 'disallow'].includes(key) && group) group.rules.push({ allow: key === 'allow', value });
  }
  if (!sitemaps.includes(`${SITE}/sitemap.xml`)) fail(where, `no "Sitemap: ${SITE}/sitemap.xml" line`);

  // The longest matching rule wins, and Allow wins a tie.
  const matches = (rule, url) => {
    const pattern = rule.value.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replace(/\\\$$/, '$');
    return rule.value !== '' && new RegExp(`^${pattern}`).test(url);
  };
  for (const { agents, rules } of groups) {
    for (const url of urls) {
      const [best] = rules
        .filter((r) => matches(r, url))
        .sort((a, b) => b.value.length - a.value.length || Number(b.allow) - Number(a.allow));
      if (best && !best.allow) fail(url, `blocked in robots.txt for ${agents.join(', ')} by "Disallow: ${best.value}"`);
    }
  }
}

/** The product site ships separately, so a missing landing page is only a warning. */
async function checkProductSite() {
  for (const url of new Set(Object.values(PRODUCT_URLS))) {
    try {
      const { status, body } = await request(url, 'follow');
      if (status !== 200) warn(url, `status ${status}, expected 200`);
      const tags = parseHtml(body);
      if (!tags.some((t) => t.name === 'h1')) warn(url, 'no <h1> in the HTML, the landing page is not there yet');
      if (!body.includes(PRODUCT_ID)) warn(url, `no ${PRODUCT_ID} in the HTML, the landing page is not there yet`);
    } catch (e) {
      warn(url, `cannot be fetched: ${e.message}`);
    }
  }
}

// ---------------------------------------------------------------- run

async function run(source) {
  const responses = new Map();
  const load = async (url) => {
    if (!responses.has(url)) {
      try {
        responses.set(url, await source.get(url));
      } catch (e) {
        fail(url, `cannot be fetched: ${e.message}`);
        responses.set(url, undefined);
      }
    }
    return responses.get(url);
  };

  // Without these there is nothing to check, so stop instead of reporting follow-up errors.
  const home = await load('/');
  const sitemapFile = await load('/sitemap.xml');
  if (home && (home.status !== 200 || !home.isHtml)) fail('/', `no homepage (status ${home.status})`);
  if (!sitemapFile || errors.length) return { pages: 0, urls: responses.size };

  const sitemap = readSitemap(sitemapFile);
  const pages = new Map();
  const linkedFrom = new Map();
  const queue = [];
  const enqueue = (url, from) => {
    if (linkedFrom.has(url)) return;
    linkedFrom.set(url, from);
    queue.push(url);
  };
  const follow = (hrefs, from) => {
    for (const href of new Set(hrefs)) {
      if (!URL.canParse(href, SITE + from)) fail(from, `link to "${href}" is not a valid address`);
      const link = internalPath(href, SITE + from);
      if (!link) continue;
      // Cloudflare rewrites e-mail addresses to /cdn-cgi/ links that crawlers cannot open.
      if (source.behindCloudflare && link.path.startsWith('/cdn-cgi/')) continue;
      if (!link.canonicalOrigin) fail(from, `link to ${href} redirects, use ${SITE}`);
      enqueue(link.path, from);
    }
  };

  ['/', ...source.list()].forEach((url) => enqueue(url, 'start'));
  for (const url of sitemap.keys()) enqueue(url, '/sitemap.xml');
  Object.values(HOMES).forEach((root) => enqueue(`${root}rss.xml`, 'start'));
  enqueue('/robots.txt', 'start');
  enqueue('/llms.txt', 'start');

  const missing = await load(MISSING_PATH);
  let notFound;
  if (missing) {
    if (missing.status !== 404) fail(MISSING_PATH, `status ${missing.status}, expected 404`);
    if (!missing.isHtml) fail('/404.html', 'there is no 404 page');
    else {
      notFound = readPage('/404.html', missing);
      if (!notFound.noindex) fail('/404.html', 'the 404 page is not noindex');
      checkBasics(notFound);
      follow(notFound.links, '/404.html');
    }
  }

  const broken = new Set();
  while (queue.length) {
    if (linkedFrom.size > MAX_URLS) {
      fail('/', `more than ${MAX_URLS} addresses found, the crawl was stopped`);
      break;
    }
    const batch = queue.splice(0, 6);
    await Promise.all(batch.map(load));
    for (const url of batch) {
      const res = responses.get(url);
      if (!res) continue;
      if (res.status !== 200) broken.add(url);
      else if (res.isHtml && url !== '/404.html') {
        const page = readPage(url, res);
        pages.set(url, page);
        follow(page.links, url);
      } else if (url === '/llms.txt') {
        follow(res.body.match(/https?:\/\/[^\s)>\]]+/g) ?? [], url);
      }
    }
  }

  // Every page with a broken link gets its own message.
  const describe = (url) => {
    const { status, location } = responses.get(url);
    return `${url} returns ${status}${location ? ` → ${location}` : ''}`;
  };
  const sources = [...pages.values(), ...(notFound ? [notFound] : [])].map((p) => [p.url, p.links]);
  const reported = new Set();
  for (const [from, links] of sources) {
    for (const url of new Set(links.map((href) => internalPath(href, SITE + from)?.path))) {
      if (!broken.has(url)) continue;
      fail(from, `internal link to ${describe(url)}`);
      reported.add(url);
    }
  }
  const ownChecks = new Set(['/robots.txt', ...Object.values(HOMES).map((root) => `${root}rss.xml`)]);
  for (const url of broken) {
    const own = sitemap.has(url) || ownChecks.has(url); // reported by their own checks
    if (!reported.has(url) && !own) {
      const from = linkedFrom.get(url);
      fail(from === 'start' ? url : from, `address ${describe(url)}`);
    }
  }

  for (const page of pages.values()) {
    checkBasics(page);
    checkHreflang(page, pages, sitemap);
    checkJsonLd(page);
    const feed = `${HOMES[langOf(page.url)]}rss.xml`;
    if (page.feeds.length !== 1 || ![feed, SITE + feed].includes(page.feeds[0])) {
      fail(page.url, `expected one link to the feed ${feed}, found ${page.feeds.join(', ') || 'none'}`);
    }
    if (!page.noindex && !sitemap.has(page.url)) fail(page.url, 'indexable page is missing from the sitemap');
  }
  for (const url of sitemap.keys()) {
    if (broken.has(url)) fail('/sitemap.xml', describe(url));
    else if (pages.get(url)?.noindex) fail('/sitemap.xml', `${url} is noindex`);
    else if (responses.get(url) && !pages.has(url)) fail('/sitemap.xml', `${url} is not an indexable page`);
  }
  for (const lang of Object.keys(HOMES)) {
    const res = responses.get(`${HOMES[lang]}rss.xml`);
    if (res) checkFeed(lang, res, pages);
  }
  const robots = responses.get('/robots.txt');
  if (robots) checkRobots(robots, [...linkedFrom.keys()].filter((url) => !broken.has(url)));

  return { pages: pages.size, urls: linkedFrom.size };
}

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes('--live');
  const dirs = args.filter((a) => a !== '--live');
  if (dirs.some((a) => a.startsWith('-')) || dirs.length > (live ? 0 : 1)) {
    throw new Error('usage: check-seo.mjs [directory | --live]');
  }
  const source = live ? liveSource() : await distSource(dirs[0] ?? 'dist');
  const { pages, urls } = await run(source);
  if (live) await checkProductSite();
  if (!pages && !errors.length) fail('/', 'no pages found');

  for (const message of warnings) console.warn(`WARNING ${message}`);
  for (const message of errors) console.error(`ERROR ${message}`);
  console.log(
    `${errors.length ? 'FAILED' : 'OK'} ${source.name}: ${pages} pages, ${urls} addresses, ${errors.length} errors, ${warnings.length} warnings`,
  );
}

try {
  await main();
} catch (e) {
  fail('check-seo', e.message);
  console.error(`ERROR ${errors.at(-1)}`);
}
process.exitCode = errors.length ? 1 : 0;
