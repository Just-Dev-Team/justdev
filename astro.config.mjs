// @ts-check
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://justdev.pl',
  output: 'static',
  trailingSlash: 'always',
  build: {
    // index.astro files produce directory-style URLs, other pages keep a .html URL.
    format: 'preserve',
  },
  i18n: {
    defaultLocale: 'pl',
    locales: ['pl', 'en', 'de', 'fr'],
    routing: { prefixDefaultLocale: false },
  },
});
