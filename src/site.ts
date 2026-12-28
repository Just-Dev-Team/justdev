// Company data shown in the footer, contact section and structured data.
// Single source of truth — update here, not in templates.
export const company = {
  name: 'JustDev Artur Węgrzyn',
  brand: 'JustDev',
  owner: 'Artur Węgrzyn',
  nip: '9592036515',
  regon: '387205469',
  vatEu: 'PL9592036515',
  street: 'ul. Stefana Okrzei 41b/16',
  postalCode: '25-526',
  city: 'Kielce',
  region: 'świętokrzyskie',
  countryCode: 'PL',
  geo: { latitude: 50.880396, longitude: 20.626557 },
  email: 'kontakt@justdev.pl',
  phoneDisplay: '+48 601 698 230',
  phoneHref: '+48601698230',
  foundingYear: 2020,
  linkedin: 'https://www.linkedin.com/in/artur-wegrzyn/',
  github: 'https://github.com/Stiuil06',
  kjug: 'https://kjug.justdev.pl/',
} as const;

// Landing page of Trener JustDev for each site language. It exists in Polish and English only.
export const productUrls = {
  pl: 'https://trener.justdev.pl/',
  en: 'https://trener.justdev.pl/en',
  de: 'https://trener.justdev.pl/en',
  fr: 'https://trener.justdev.pl/en',
} as const;

// Shown in the footer as "content updated". Bump when you change the site's content.
export const contentUpdated = '2026-12-28';
