/**
 * Article récupéré à la volée quand le corpus n'en a pas.
 *
 * Règle de langue, appliquée à l'ouverture :
 *   1. la version de la langue du pays visé (Wikidata P17 → P37 → P424) ;
 *   2. si elle est trop faible, la version la plus fournie parmi **toutes** les
 *      langues disponibles pour cette entité, mesurées par leur taille réelle ;
 *   3. à égalité : langue locale, puis français, puis anglais.
 *
 * L'article retenu est affiché dans sa langue, puis traduit à l'écran.
 */

const WIKIDATA = 'https://www.wikidata.org/w/api.php';

/** En dessous, la version du pays est une ébauche : on compare les autres. */
export const WEAK_ARTICLE_BYTES = 1_500;

/** Mesures simultanées : au-delà, les wikis commencent à limiter. */
const MEASURE_CONCURRENCY = 6;

/** Ordre de départage à taille égale. */
const TIE_BREAK = ['fr', 'en'];

export interface LiveArticle {
  lang: string;
  title: string;
  url: string;
  html: string;
  /** Pourquoi cette langue : locale, ou la plus fournie. */
  choice: 'local' | 'longest';
  /** Taille de l'article retenu, en octets de wikitexte. */
  bytes: number;
  /** Langues examinées. */
  candidates: number;
}

interface ClaimValue {
  mainsnak?: { datavalue?: { value?: { id?: string } | string } };
}

type Claims = Record<string, ClaimValue[]>;

const memory = new Map<string, LiveArticle | null>();

function ids(claims: Claims | undefined, property: string): string[] {
  const out: string[] = [];
  for (const claim of claims?.[property] ?? []) {
    const value = claim.mainsnak?.datavalue?.value;
    if (value && typeof value === 'object' && typeof value.id === 'string') out.push(value.id);
  }
  return out;
}

function strings(claims: Claims | undefined, property: string): string[] {
  const out: string[] = [];
  for (const claim of claims?.[property] ?? []) {
    const value = claim.mainsnak?.datavalue?.value;
    if (typeof value === 'string') out.push(value);
  }
  return out;
}

async function json<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

async function qidByName(name: string): Promise<string | null> {
  for (const language of ['fr', 'en']) {
    const payload = await json<{ search?: { id?: string }[] }>(
      `${WIKIDATA}?action=wbsearchentities&format=json&language=${language}&uselang=${language}&type=item&limit=5&search=${encodeURIComponent(name)}`,
    );
    const id = payload?.search?.[0]?.id;
    if (id) return id;
  }
  return null;
}

async function countryLanguages(countryQid: string): Promise<string[]> {
  const payload = await json<{ entities?: Record<string, { claims?: Claims }> }>(
    `${WIKIDATA}?action=wbgetentities&format=json&props=claims&ids=${countryQid}`,
  );
  const languageQids = ids(payload?.entities?.[countryQid]?.claims, 'P37');
  if (languageQids.length === 0) return [];
  const languages = await json<{ entities?: Record<string, { claims?: Claims }> }>(
    `${WIKIDATA}?action=wbgetentities&format=json&props=claims&ids=${languageQids.join('|')}`,
  );
  return languageQids
    .flatMap((qid) => strings(languages?.entities?.[qid]?.claims, 'P424'))
    .filter((code) => code.length > 0);
}

/** Taille en octets de wikitexte d'un article, 0 s'il n'existe pas. */
async function pageBytes(lang: string, title: string): Promise<number> {
  const payload = await json<{
    query?: { pages?: Record<string, { length?: number; missing?: string }> };
  }>(
    `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&prop=info&titles=${encodeURIComponent(title)}`,
  );
  const page = Object.values(payload?.query?.pages ?? {})[0];
  return page && page.missing === undefined ? (page.length ?? 0) : 0;
}

async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item === undefined) return;
      results[index] = await worker(item);
    }
  }));
  return results;
}

function stripChrome(root: Element): void {
  const drop = [
    '.mw-editsection', '.navbox', '.navbox-styles', '.vertical-navbox', '.reflist',
    'ol.references', '.mw-references-wrap', 'sup.reference', '.catlinks', '#toc',
    '.toc', '.mw-table-of-contents', '.hatnote', '.ambox', '.sistersitebox',
    '.portalbox', '.portal-bar', '.shortdescription', '.printfooter', '.mbox-small',
  ].join(',');
  for (const node of Array.from(root.querySelectorAll(drop))) node.remove();
  for (const paragraph of Array.from(root.querySelectorAll('p'))) {
    const text = paragraph.textContent.trim();
    if (text.length < 220 && /^modifier\b/i.test(text) && /modifier le code|voir Wikidata/i.test(text)) {
      paragraph.remove();
    }
  }
}

function sanitizeLiveHtml(raw: string): string {
  if (typeof DOMParser === 'undefined') return '';
  const document = new DOMParser().parseFromString(`<body>${raw}</body>`, 'text/html');
  const root = document.querySelector('.mw-parser-output') ?? document.body;
  stripChrome(root);
  return root.innerHTML;
}

export async function fetchLiveArticle(name: string): Promise<LiveArticle | null> {
  if (memory.has(name)) return memory.get(name) ?? null;

  const qid = await qidByName(name);
  if (!qid) return null;

  // Toutes les langues qui ont une page pour cette entité, sans filtre.
  const entity = await json<{
    entities?: Record<string, { claims?: Claims; sitelinks?: Record<string, { title?: string }> }>;
  }>(`${WIKIDATA}?action=wbgetentities&format=json&props=claims|sitelinks&ids=${qid}`);
  const data = entity?.entities?.[qid];
  if (!data) return null;

  const titles = new Map<string, string>();
  for (const [site, link] of Object.entries(data.sitelinks ?? {})) {
    const code = site.replace(/wiki$/, '');
    if (link.title) titles.set(code, link.title);
  }
  if (titles.size === 0) return null;

  const country = ids(data.claims, 'P17')[0];
  const locals = country ? await countryLanguages(country) : [];
  const localLang = locals.find((code) => titles.has(code));

  let chosen: { lang: string; title: string; bytes: number; choice: 'local' | 'longest' } | null = null;

  // 1. La version du pays, si elle n'est pas une ébauche.
  if (localLang) {
    const title = titles.get(localLang) ?? '';
    const bytes = title ? await pageBytes(localLang, title) : 0;
    if (bytes >= WEAK_ARTICLE_BYTES) {
      chosen = { lang: localLang, title, bytes, choice: 'local' };
    }
  }

  // 2. Sinon, la plus fournie parmi toutes les langues disponibles.
  let examined = 0;
  if (!chosen) {
    const candidates = [...titles.entries()];
    const measured = await mapLimit(candidates, MEASURE_CONCURRENCY, async ([lang, title]) => ({
      lang, title, bytes: await pageBytes(lang, title),
    }));
    examined = measured.length;
    const rank = (lang: string): number => {
      const localRank = locals.indexOf(lang);
      if (localRank >= 0) return -1000 + localRank;
      const tie = TIE_BREAK.indexOf(lang);
      if (tie >= 0) return tie;
      return 100;
    };
    const best = measured
      .filter((item) => item.bytes > 0)
      .sort((a, b) => (b.bytes - a.bytes) || (rank(a.lang) - rank(b.lang)))[0];
    if (best) chosen = { ...best, choice: best.lang === localLang ? 'local' : 'longest' };
  }

  if (!chosen || chosen.bytes === 0) {
    memory.set(name, null);
    return null;
  }

  const parsed = await json<{ parse?: { text?: { '*': string } } }>(
    `https://${chosen.lang}.wikipedia.org/w/api.php?action=parse&format=json&origin=*&prop=text&redirects=1&page=${encodeURIComponent(chosen.title)}`,
  );
  const raw = parsed?.parse?.text?.['*'];
  if (!raw) return null;

  const html = sanitizeLiveHtml(raw);
  if (!html) return null;

  const result: LiveArticle = {
    lang: chosen.lang,
    title: chosen.title,
    url: `https://${chosen.lang}.wikipedia.org/wiki/${encodeURIComponent(chosen.title.replace(/ /g, '_'))}`,
    html,
    choice: chosen.choice,
    bytes: chosen.bytes,
    candidates: examined || titles.size,
  };
  memory.set(name, result);
  return result;
}
