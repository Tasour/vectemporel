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

/**
 * Wikis à dominante générée par robot : ils ne peuvent détrôner la langue du
 * pays ou l'anglais que s'ils sont nettement plus longs.
 */
const ROBOT_WIKIS = new Set(['ceb', 'war', 'min', 'uz', 'kk']);
const ROBOT_MARGIN = 1.5;

/** Mesures simultanées : au-delà, les wikis commencent à limiter. */
const MEASURE_CONCURRENCY = 6;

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

/**
 * Le nom demandé ressemble-t-il aux titres de l'élément retenu ? Sans fragment
 * commun d'au moins six caractères, c'est un homonyme : on préfère « aucune
 * page » à un article faux.
 */
function plausible(name: string, titles: Map<string, string>): boolean {
  const target = normalizeLabel(name);
  if (target.length < 4) return true;
  for (const title of titles.values()) {
    const candidate = normalizeLabel(title);
    if (candidate.length < 3) continue;
    if (candidate.includes(target) || target.includes(candidate)) return true;
    let best = 0;
    for (let i = 0; i < target.length; i += 1) {
      for (let j = 0; j < candidate.length; j += 1) {
        let k = 0;
        while (target[i + k] && candidate[j + k] && target[i + k] === candidate[j + k]) k += 1;
        if (k > best) best = k;
      }
    }
    if (best >= 6) return true;
  }
  return false;
}

/** Normalisation identique à celle de l'index du corpus. */
function normalizeLabel(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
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
    // Seulement les Wikipédias linguistiques : « iswikibooks » ou
    // « commonswiki » ne sont pas des langues.
    if (!site.endsWith('wiki')) continue;
    const code = site.slice(0, -4);
    const plausible = /^[a-z]{2,3}(-[a-z0-9]+)*$/.test(code) || code === 'simple';
    if (plausible && link.title) titles.set(code, link.title);
  }
  if (titles.size === 0) return null;
  if (!plausible(name, titles)) {
    memory.set(name, null);
    return null;
  }

  const country = ids(data.claims, 'P17')[0];
  const locals = country ? await countryLanguages(country) : [];
  // Règle unique : l'article le plus fourni gagne, toutes langues mesurées.
  // La langue du pays n'est retenue qu'à égalité de taille ; le français n'a
  // aucun privilège, il n'arrive que par la traduction à l'écran.
  const measured = await mapLimit([...titles.entries()], MEASURE_CONCURRENCY, async ([lang, title]) => ({
    lang, title, bytes: await pageBytes(lang, title),
  }));
  const examined = measured.length;
  const richest = measured
    .filter((item) => item.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes)[0];
  const localBest = measured
    .filter((item) => item.bytes > 0 && locals.includes(item.lang))
    .sort((a, b) => b.bytes - a.bytes)[0];

  // Garde-fou : un wiki robotisé ne l'emporte que s'il est 1,5 fois plus long
  // que la meilleure version « humaine » (langue du pays ou anglais).
  const reference = measured
    .filter((item) => item.bytes > 0 && !ROBOT_WIKIS.has(item.lang) && (locals.includes(item.lang) || item.lang === 'en'))
    .sort((a, b) => b.bytes - a.bytes)[0];
  const robotDemoted = richest !== undefined
    && ROBOT_WIKIS.has(richest.lang)
    && reference !== undefined
    && richest.bytes < reference.bytes * ROBOT_MARGIN;

  const effective = robotDemoted ? reference : richest;
  const localWins = localBest?.bytes === effective?.bytes;
  const pick: { lang: string; title: string; bytes: number } | null = localWins && localBest
    ? localBest
    : (effective ?? null);

  if (pick === null || pick.bytes === 0) {
    memory.set(name, null);
    return null;
  }

  const chosen = { ...pick, choice: localWins ? ('local' as const) : ('longest' as const) };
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
