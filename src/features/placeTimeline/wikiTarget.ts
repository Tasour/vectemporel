/**
 * Résolution des cibles Wikipédia.
 *
 * Trois chemins, du plus fiable au plus approximatif :
 *   1. le slug `wiki` des métadonnées (enwiki) → sitelink frwiki via Wikidata ;
 *   2. le titre français exact (provinces) ;
 *   3. la recherche plein texte, acceptée seulement si le meilleur résultat
 *      porte le nom demandé — sinon on renvoie `null` plutôt qu'un homonyme.
 *
 * Aucune invention : `null` signifie « non enrichi » et l'appelant l'affiche.
 */

export type WikipediaFetcher = (url: string) => Promise<unknown>;

export type WikiSource = 'metadata' | 'exact' | 'search' | 'fallback';

export interface WikiTarget {
  /** Langue de l'article ouvert. */
  lang: 'fr';
  /** Titre exact de la page. */
  title: string;
  /** URL canonique. */
  url: string;
  source: WikiSource;
}

const FR_API = 'https://fr.wikipedia.org/w/api.php';
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const TIMEOUT_MS = 6000;
const CACHE_KEY = 'vectemporel.wiki.v1';
const CACHE_LIMIT = 2000;

/** Cache mémoire de session, doublé d'un cache persistant borné. */
const memory = new Map<string, WikiTarget | null>();
let persistent: Record<string, WikiTarget | null> | null = null;

function readPersistent(): Record<string, WikiTarget | null> {
  if (persistent) return persistent;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    persistent = raw ? (JSON.parse(raw) as Record<string, WikiTarget | null>) : {};
  } catch {
    persistent = {};
  }
  return persistent;
}

function writePersistent(): void {
  try {
    const store = readPersistent();
    const entries = Object.entries(store);
    if (entries.length > CACHE_LIMIT) {
      // Les entrées les plus anciennes sortent : on reconstruit l'objet au lieu
      // de supprimer des clés dynamiques.
      persistent = Object.fromEntries(entries.slice(entries.length - CACHE_LIMIT));
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(persistent ?? store));
  } catch {
    // Quota ou stockage indisponible : le cache mémoire suffit.
  }
}

export function readCache(key: string): WikiTarget | null | undefined {
  if (memory.has(key)) return memory.get(key);
  const store = readPersistent();
  if (key in store) {
    const value = store[key] ?? null;
    memory.set(key, value);
    return value;
  }
  return undefined;
}

export function writeCache(key: string, value: WikiTarget | null): void {
  memory.set(key, value);
  const store = readPersistent();
  store[key] = value;
  writePersistent();
}

/** Vide les caches (tests et réglages). */
export function clearWikiCache(): void {
  memory.clear();
  persistent = {};
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    // ignoré
  }
}

export function wikiUrl(title: string, lang = 'fr'): string {
  return `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
}

/** Fetcher par défaut : JSON, timeout, User-Agent identifiable. */
export const defaultFetcher: WikipediaFetcher = async (url) => {
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(); }, TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    return (await response.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
};

interface QueryPages {
  query?: { pages?: Record<string, { title?: string; missing?: string }> };
}

function firstPage(payload: unknown): { title?: string; missing?: string } | undefined {
  const pages = (payload as QueryPages).query?.pages;
  if (!pages) return undefined;
  return Object.values(pages)[0];
}

/** Titre français exact, sans redirection ni page d'homonymie manquante. */
export async function resolveExactTitle(
  name: string,
  fetcher: WikipediaFetcher = defaultFetcher,
): Promise<string | null> {
  const url = `${FR_API}?action=query&format=json&origin=*&redirects=1&titles=${encodeURIComponent(name)}`;
  const page = firstPage(await fetcher(url));
  if (!page || page.missing !== undefined) return null;
  return page.title ?? null;
}

interface SearchPayload {
  query?: { search?: { title?: string; snippet?: string }[] };
}

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Recherche plein texte. Le résultat n'est retenu que si son titre normalisé
 * est identique au nom demandé : « Salonica » ne doit pas ouvrir « Salonique »
 * par hasard, mais « Valence » ne doit pas ouvrir « Valence (Espagne) ».
 */
export async function resolveBySearch(
  name: string,
  fetcher: WikipediaFetcher = defaultFetcher,
): Promise<string | null> {
  const url = `${FR_API}?action=query&format=json&origin=*&list=search&srlimit=5&srsearch=${encodeURIComponent(name)}`;
  const payload = (await fetcher(url)) as SearchPayload;
  const results = payload.query?.search ?? [];
  const wanted = normalize(name);
  const exact = results.find((entry) => entry.title !== undefined && normalize(entry.title) === wanted);
  return exact?.title ?? null;
}

/** Province : titre exact, puis recherche stricte. */
export async function resolveProvinceTitle(
  name: string,
  fetcher: WikipediaFetcher = defaultFetcher,
): Promise<WikiTarget | null> {
  const key = `province:${name}`;
  const cached = readCache(key);
  if (cached !== undefined) return cached;

  let target: WikiTarget | null = null;
  try {
    const exact = await resolveExactTitle(name, fetcher);
    if (exact) {
      target = { lang: 'fr', title: exact, url: wikiUrl(exact), source: 'exact' };
    } else {
      const found = await resolveBySearch(name, fetcher);
      if (found) target = { lang: 'fr', title: found, url: wikiUrl(found), source: 'search' };
    }
  } catch {
    target = null;
  }

  writeCache(key, target);
  return target;
}

interface WikidataSitelinks {
  entities?: Record<string, { sitelinks?: { frwiki?: { title?: string } } }>;
}

/** Entité : slug enwiki des métadonnées → sitelink frwiki. */
export async function resolveEntityFromSlug(
  enwikiSlug: string,
  fetcher: WikipediaFetcher = defaultFetcher,
): Promise<string | null> {
  const url = `${WIKIDATA_API}?action=wbgetentities&format=json&origin=*&redirects=yes&props=sitelinks&sitefilter=frwiki&sites=enwiki&titles=${encodeURIComponent(enwikiSlug)}`;
  const payload = (await fetcher(url)) as WikidataSitelinks;
  const entity = Object.values(payload.entities ?? {})[0];
  return entity?.sitelinks?.frwiki?.title ?? null;
}

export interface EntityWikiInput {
  /** Nom affiché (français) de l'entité. */
  name: string;
  /** Slug enwiki fourni par les métadonnées, quand il existe. */
  enwikiSlug?: string;
}

/**
 * Entité : slug → frwiki, sinon titre exact du nom, sinon lien direct sur le
 * nom. Le dernier recours reste un lien Wikipédia plausible, jamais un
 * article inventé ; `source` dit lequel des chemins a servi.
 */
export async function resolveEntityTarget(
  input: EntityWikiInput,
  fetcher: WikipediaFetcher = defaultFetcher,
): Promise<WikiTarget> {
  const key = `entity:${input.enwikiSlug ?? input.name}`;
  const cached = readCache(key);
  if (cached !== undefined && cached !== null) return cached;

  if (input.enwikiSlug) {
    try {
      const frTitle = await resolveEntityFromSlug(input.enwikiSlug, fetcher);
      if (frTitle) {
        const target: WikiTarget = { lang: 'fr', title: frTitle, url: wikiUrl(frTitle), source: 'metadata' };
        writeCache(key, target);
        return target;
      }
    } catch {
      // on continue avec les replis
    }
  }

  try {
    const exact = await resolveExactTitle(input.name, fetcher);
    if (exact) {
      const target: WikiTarget = { lang: 'fr', title: exact, url: wikiUrl(exact), source: 'exact' };
      writeCache(key, target);
      return target;
    }
  } catch {
    // on continue avec le repli
  }

  const fallback: WikiTarget = { lang: 'fr', title: input.name, url: wikiUrl(input.name), source: 'fallback' };
  writeCache(key, fallback);
  return fallback;
}
