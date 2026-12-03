/**
 * Corpus de recherche v3 : l'article entier, dans la langue la plus légitime.
 *
 *   npx tsx scripts/build-research.ts --witness
 *   npx tsx scripts/build-research.ts --rate 3 --concurrency 3
 *
 * Choix de langue (règle produit) :
 *   1. langue officielle du pays moderne (Wikidata P17 → P37 → P424) ;
 *   2. si son article atteint le seuil, il gagne ;
 *   3. sinon, la page la plus longue toutes langues confondues ;
 *   4. si rien n'atteint le seuil, l'item est « vide » (jamais un faux).
 *
 * Le contenu est stocké en HTML assaini (habillage retiré, texte/images/
 * tableaux conservés). Aucune traduction ici : elle se fait à l'écran.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'public/research');
const CACHE_DIR = path.join(ROOT, 'research/.cache');
const PROVINCE_DIR = path.join(OUT_DIR, 'provinces');
const ENTITY_DIR = path.join(OUT_DIR, 'entities');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const LINKS_CACHE = path.join(CACHE_DIR, 'sitelinks.json');
const COUNTRIES_CACHE = path.join(CACHE_DIR, 'countries.json');
const LANGUAGES_CACHE = path.join(CACHE_DIR, 'languages.json');
const LENGTHS_CACHE = path.join(CACHE_DIR, 'lengths.json');
const METADATA_CACHE = path.join(CACHE_DIR, 'metadata.json');

const MIRROR = 'https://tasour.github.io/vectemporel/api/v1';
const MIRROR_METADATA = `${MIRROR}/raw/metadata_type_g_f_provinces_ruler_culture_religion_capital_province_religionGeneral.json`;
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const USER_AGENT = 'Vectemporel-research/3.0 (https://github.com/tasour/vectemporel; corpus build)';
const CORPUS_VERSION = 11;

/** Toutes les langues des sitelinks sont mesurées : aucune liste fixe. */

/**
 * Codes de langue officiels de Wikimedia (sitematrix), pour ne pas confondre
 * une langue avec un autre projet (« iswikibooks », « enwikisource »).
 * Repli sur un motif plausible si la liste n'a pas été récupérée.
 */
const OFFICIAL_CODES: Set<string> = (() => {
  try {
    return new Set(JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'languages-official.json'), 'utf8')) as string[]);
  } catch {
    return new Set<string>();
  }
})();

/** Une clé de sitelink désigne-t-elle bien un Wikipédia linguistique ? */
function languageOfSite(site: string): string | null {
  if (!site.endsWith('wiki')) return null;
  const code = site.slice(0, -4);
  if (OFFICIAL_CODES.size > 0) return OFFICIAL_CODES.has(code) ? code : null;
  return /^[a-z]{2,3}(-[a-z0-9]+)*$/.test(code) || code === 'simple' ? code : null;
}

/**
 * Wikis à dominante générée par robot (Lsjbot et apparentés) : leurs articles
 * sont longs et réguliers, donc ils gagnent au nombre de caractères sans être
 * plus riches. Ils ne peuvent détrôner la langue du pays ou l'anglais que s'ils
 * sont nettement plus longs.
 */
const ROBOT_WIKIS = new Set(['ceb', 'war', 'min', 'uz', 'kk']);

/** Marge exigée pour qu'un wiki robotisé l'emporte. */
const ROBOT_MARGIN = 1.5;

/**
 * Applique le garde-fou de plausibilité : si le gagnant vient d'un wiki
 * robotisé, on lui préfère la meilleure version « humaine » (langue du pays ou
 * anglais) sauf s'il est au moins 1,5 fois plus long.
 */
function plausibleWinner<T extends { lang: string; bytes: number }>(
  richest: T,
  measured: T[],
  locals: string[],
): T {
  if (!ROBOT_WIKIS.has(richest.lang)) return richest;
  const reference = measured
    .filter((candidate) => candidate.bytes > 0
      && !ROBOT_WIKIS.has(candidate.lang)
      && (locals.includes(candidate.lang) || candidate.lang === 'en'))
    .sort((a, b) => b.bytes - a.bytes)[0];
  if (!reference) return richest;
  return richest.bytes >= reference.bytes * ROBOT_MARGIN ? richest : reference;
}

type Options = {
  limit: number;
  only: 'all' | 'provinces' | 'entities';
  resume: boolean;
  force: boolean;
  max: number;
  rate: number;
  concurrency: number;
  manifestOnly: boolean;
  witness: boolean;
};

function parseArgs(argv: string[]): Options {
  const get = (name: string): string | undefined => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  return {
    limit: Number.parseInt(get('--limit') ?? '0', 10) || 0,
    only: (get('--only') as Options['only']) ?? 'all',
    resume: argv.includes('--resume'),
    force: argv.includes('--force'),
    max: Number.parseInt(get('--max') ?? '0', 10) || 0,
    rate: Number.parseFloat(get('--rate') ?? '3') || 3,
    concurrency: Number.parseInt(get('--concurrency') ?? '3', 10) || 3,
    manifestOnly: argv.includes('--manifest-only'),
    witness: argv.includes('--witness'),
  };
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/* ------------------------------------------------------------------ */
/* Réseau                                                              */
/* ------------------------------------------------------------------ */

let nextSlot = 0;

async function throttle(rate: number): Promise<void> {
  const interval = 1000 / rate;
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + interval;
  await sleep(at - now);
}

async function fetchJson(url: string, rate: number, attempt = 0): Promise<unknown> {
  await throttle(rate);
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(); }, 25_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    const body = await response.text();
    if (response.status === 429 || !body.trimStart().startsWith('{')) {
      if (attempt < 4) {
        const wait = 30_000 * (2 ** attempt);
        process.stderr.write(`  ⏳ quota, pause ${String(wait / 1000)}s\n`);
        await sleep(wait);
        return fetchJson(url, rate, attempt + 1);
      }
      throw new Error('quota dépassé');
    }
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    return JSON.parse(body) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Wikidata : pays, langues officielles, sitelinks                     */
/* ------------------------------------------------------------------ */

interface ClaimStatement {
  mainsnak?: { datavalue?: { value?: { id?: string } | string } };
}

type Claims = Record<string, ClaimStatement[]>;

function claimIds(claims: Claims | undefined, property: string): string[] {
  const out: string[] = [];
  const statements = claims?.[property];
  if (!statements) return out;
  for (const claim of statements) {
    const value = claim.mainsnak?.datavalue?.value;
    if (value && typeof value === 'object' && typeof value.id === 'string') out.push(value.id);
  }
  return out;
}

/** Valeurs littérales (P424 code de langue) : la valeur est une chaîne. */
function claimStrings(claims: Claims | undefined, property: string): string[] {
  const out: string[] = [];
  const statements = claims?.[property];
  if (!statements) return out;
  for (const claim of statements) {
    const value = claim.mainsnak?.datavalue?.value;
    if (typeof value === 'string') out.push(value);
  }
  return out;
}

interface EntityPayload {
  entities?: Record<string, {
    sitelinks?: Record<string, { title?: string }>;
    claims?: Claims;
  }>;
}

/** Un seul appel : sitelinks complets + claims (dont P17 pays). */
async function entityData(qid: string, rate: number): Promise<{ titles: Record<string, string>; country: string | null }> {
  const url = `${WIKIDATA_API}?action=wbgetentities&format=json&props=sitelinks|claims&ids=${qid}`;
  const payload = (await fetchJson(url, rate)) as EntityPayload;
  const entity = payload.entities?.[qid];
  const titles: Record<string, string> = {};
  for (const [site, link] of Object.entries(entity?.sitelinks ?? {})) {
    // Uniquement les Wikipédias linguistiques : les clés « fiwikiquote »,
    // « enwikisource » ou « commonswiki » ne sont pas des langues.
    const code = languageOfSite(site);
    if (code && link.title) titles[code] = link.title;
  }
  const country = claimIds(entity?.claims, 'P17')[0] ?? null;
  return { titles, country };
}

/**
 * Repli quand la métadonnée n'a pas de slug enwiki : on cherche l'entité par
 * son nom en français. Le premier candidat qui possède au moins un article
 * dans nos langues gagne ; sinon l'item reste vide.
 */
async function qidByName(name: string, rate: number): Promise<string | null> {
  const searchUrl = `${WIKIDATA_API}?action=wbsearchentities&format=json&language=fr&uselang=fr&type=item&limit=5&search=${encodeURIComponent(name)}`;
  const payload = (await fetchJson(searchUrl, rate)) as { search?: { id?: string }[] };
  if (process.env['RESEARCH_DEBUG']) process.stderr.write(`    recherche "${name}" → ${String((payload.search ?? []).length)} candidats\n`);
  for (const candidate of (payload.search ?? []).slice(0, 4)) {
    if (!candidate.id) continue;
    try {
      const entityUrl = `${WIKIDATA_API}?action=wbgetentities&format=json&props=sitelinks|claims&ids=${candidate.id}`;
      const entity = (await fetchJson(entityUrl, rate)) as EntityPayload;
      const links = entity.entities?.[candidate.id]?.sitelinks ?? {};
      if (Object.keys(links).length > 0) return candidate.id;
      if (process.env['RESEARCH_DEBUG']) process.stderr.write(`      ${String(candidate.id)} : ${String(Object.keys(links).length)} sitelink\n`);
    } catch (error) {
      if (process.env['RESEARCH_DEBUG']) process.stderr.write(`      ${String(candidate.id)} erreur: ${String(error)}\n`);
    }
  }
  return null;
}

async function qidFromEnwiki(slug: string, rate: number): Promise<string | null> {
  const url = `${WIKIDATA_API}?action=wbgetentities&format=json&redirects=yes&props=sitelinks&sitefilter=enwiki&sites=enwiki&titles=${encodeURIComponent(slug)}`;
  const payload = (await fetchJson(url, rate)) as { entities?: Record<string, unknown> };
  const id = Object.keys(payload.entities ?? {})[0];
  return id && id !== '-1' ? id : null;
}

/** Langues officielles d'un pays, via P37 puis P424 (code wiki). */
async function countryLanguages(countryQid: string, rate: number, languages: Record<string, string>): Promise<string[]> {
  const url = `${WIKIDATA_API}?action=wbgetentities&format=json&props=claims&ids=${countryQid}`;
  const payload = (await fetchJson(url, rate)) as EntityPayload;
  const languageQids = claimIds(payload.entities?.[countryQid]?.claims, 'P37');

  const missing = languageQids.filter((id) => languages[id] === undefined);
  if (missing.length > 0) {
    const langUrl = `${WIKIDATA_API}?action=wbgetentities&format=json&props=claims&ids=${missing.map((id) => id).join('|')}`;
    const langPayload = (await fetchJson(langUrl, rate)) as EntityPayload;
    for (const qid of missing) {
      const claims = langPayload.entities?.[qid]?.claims;
      const codes = claimStrings(claims, 'P424');
      languages[qid] = codes[0] ?? '';
    }
  }
  return languageQids.map((id) => languages[id] ?? '').filter((code) => code.length > 0);
}

/* ------------------------------------------------------------------ */
/* Longueurs                                                           */
/* ------------------------------------------------------------------ */

interface LengthsPayload {
  query?: {
    pages?: Record<string, { title?: string; length?: number; missing?: string }>;
    normalized?: { from?: string; to?: string }[];
    redirects?: { from?: string; to?: string }[];
  };
}

async function lengths(lang: string, titles: string[], rate: number): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=info&titles=${encodeURIComponent(titles.join('|'))}`;
  const payload = (await fetchJson(url, rate)) as LengthsPayload;
  const byTitle = new Map<string, { length?: number; missing?: string }>();
  for (const page of Object.values(payload.query?.pages ?? {})) {
    if (page.title) byTitle.set(page.title, page);
  }
  const forward = new Map<string, string>();
  for (const entry of payload.query?.normalized ?? []) if (entry.from && entry.to) forward.set(entry.from, entry.to);
  for (const entry of payload.query?.redirects ?? []) if (entry.from && entry.to) forward.set(entry.from, entry.to);
  for (const original of titles) {
    let current = original;
    for (let hop = 0; hop < 4; hop += 1) {
      const next = forward.get(current);
      if (!next || next === current) break;
      current = next;
    }
    const page = byTitle.get(current);
    if (page && page.missing === undefined) result.set(original, page.length ?? 0);
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Assainissement du HTML                                              */
/* ------------------------------------------------------------------ */

/** Habillage : ce qui n'est pas l'article. Liste validée par mesure. */
const DROP_SELECTORS = [
  'style', 'script', 'noscript', 'link', 'meta',
  '.mw-editsection', '[class*="mw-editsection"]', '.mw-jump-link', '.mw-indicators', '.mw-headline-number', '.mw-empty-elt',
  '.navbox', '.navbox-styles', '.vertical-navbox', '.navbox-inner', '.navbox-list',
  '.reflist', 'ol.references', '.mw-references-wrap', 'sup.reference', '.mw-cite-backlink',
  '.printfooter', '.catlinks', '#toc', '.toc', '.mw-table-of-contents',
  '.hatnote', '.ambox', '.mbox-small', '.sistersitebox', '.portalbox', '.portal-bar',
  '.shortdescription', '.mw-hidden-catlinks', '.mw-kartographer-maplink',
  '.mw-editsection-bracket', '.metadata',
].join(',');

const ALLOWED_TAGS = new Set([
  'p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'small', 'big',
  'span', 'div', 'section', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'q', 'cite', 'code', 'pre',
  'figure', 'figcaption', 'img', 'a',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  'hr', 'abbr', 'time', 'mark',
]);

const ALLOWED_ATTRS = new Set([
  'href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'scope', 'lang', 'dir',
  'width', 'height', 'id', 'datetime', 'data-kind', 'loading', 'decoding',
]);

export interface SanitizedArticle {
  html: string;
  chars: number;
  images: number;
  tables: number;
  links: number;
}

/**
 * Ne garde que le corps de l'article, sans habillage, sans classe ni style.
 * Toutes les URL deviennent absolues ; les liens internes pointent vers
 * l'article source (c'est lui qui fait foi).
 */
export function sanitizeArticle(rawHtml: string, lang: string): SanitizedArticle {
  const dom = new JSDOM(`<body>${rawHtml}</body>`);
  const doc = dom.window.document;
  const root = doc.querySelector('.mw-parser-output') ?? doc.body;

  for (const node of Array.from(root.querySelectorAll(DROP_SELECTORS))) node.remove();

  const walk = (node: Element): void => {
    for (const child of Array.from(node.children)) {
      const tag = child.tagName.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        // Balise inconnue : on garde son contenu, on jette l'enveloppe.
        const parent = child.parentNode;
        if (parent) {
          while (child.firstChild) parent.insertBefore(child.firstChild, child);
          child.remove();
          continue;
        }
      }
      walk(child);
    }

    if (!ALLOWED_TAGS.has(node.tagName.toLowerCase())) return;

    // Lue avant la purge des attributs : `class` disparaît juste après.
    const classes = node.getAttribute('class') ?? '';

    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      if (!ALLOWED_ATTRS.has(name)) {
        node.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href') {
        const href = attr.value;
        if (href.startsWith('/wiki/')) {
          node.setAttribute('href', `https://${lang}.wikipedia.org${href}`);
        } else if (href.startsWith('#')) {
          // Ancre interne : la cible a souvent disparu avec les références.
          node.removeAttribute('href');
        } else if (href.startsWith('//')) {
          node.setAttribute('href', `https:${href}`);
        }
      }
      if (name === 'src') {
        const src = attr.value;
        if (src.startsWith('//')) node.setAttribute('src', `https:${src}`);
        else if (src.startsWith('/')) node.setAttribute('src', `https://${lang}.wikipedia.org${src}`);
        node.setAttribute('loading', 'lazy');
        node.setAttribute('decoding', 'async');
      }
    }

    // Quelques classes porteuses de sens deviennent des attributs stables,
    // puis tout le reste disparaît (le CSS de l'app fait le travail).
    if (/\binfobox\b/.test(classes)) node.setAttribute('data-kind', 'infobox');
    else if (/\bwikitable\b/.test(classes)) node.setAttribute('data-kind', 'table');
    else if (/\bthumb\b/.test(classes)) node.setAttribute('data-kind', 'figure');
    else if (/\bthumbcaption\b/.test(classes)) node.setAttribute('data-kind', 'caption');
    node.removeAttribute('class');
    node.removeAttribute('style');
    node.removeAttribute('srcset');
    node.removeAttribute('data-src');
  };

  walk(root);

  // Barre « modifier - modifier le code - voir Wikidata » : ce n'est pas du contenu.
  for (const paragraph of Array.from(root.querySelectorAll('p'))) {
    const text = (paragraph.textContent ?? '').trim();
    if (text.length < 220 && /^modifier\b/i.test(text) && /modifier le code|voir Wikidata/i.test(text)) {
      paragraph.remove();
    }
  }

  // Éléments devenus vides après nettoyage.
  for (const node of Array.from(root.querySelectorAll('p, div, span, li, section'))) {
    if (!node.textContent?.trim() && node.querySelectorAll('img, table').length === 0) node.remove();
  }

  const html = root.innerHTML.trim();
  return {
    html,
    chars: (root.textContent ?? '').replace(/\s+/g, ' ').trim().length,
    images: root.querySelectorAll('img').length,
    tables: root.querySelectorAll('table').length,
    links: root.querySelectorAll('a[href]').length,
  };
}

async function parseArticle(lang: string, title: string, rate: number): Promise<string | null> {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=parse&format=json&prop=text&redirects=1&page=${encodeURIComponent(title)}`;
  const payload = (await fetchJson(url, rate)) as { parse?: { text?: { '*': string } } };
  return payload.parse?.text?.['*'] ?? null;
}

/* ------------------------------------------------------------------ */
/* Écriture                                                            */
/* ------------------------------------------------------------------ */

function saveGzip(file: string, value: unknown): { sha: string; bytes: number } {
  const json = `${JSON.stringify(value)}\n`;
  const buffer = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 });
  const sha = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12);
  if (!(fs.existsSync(file) && fs.readFileSync(file).equals(buffer))) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, file);
  }
  return { sha, bytes: buffer.length };
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value)}\n`);
}

/** Réécrit l'en-tête d'un article inchangé, sans réseau. */
function reuseExisting(
  file: string,
  lang: string,
  title: string,
  candidates: number,
  identity: Record<string, unknown>,
): { sha: string; bytes: number } | null {
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')) as {
      status?: string;
      source?: { lang?: string; title?: string; [key: string]: unknown };
      [key: string]: unknown;
    };
    if (parsed.status !== 'ok') return null;
    if (parsed.source?.lang !== lang || parsed.source.title !== title) return null;
    const updated = {
      ...parsed,
      // L'identité vient du jeu de données courant, jamais du fichier : un
      // ancien corpus peut porter un identifiant Chronas obsolète, ce qui
      // cassait le lien entre le libellé affiché et l'article.
      ...identity,
      v: CORPUS_VERSION,
      source: { ...parsed.source, candidates },
    };
    return saveGzip(file, updated);
  } catch {
    return null;
  }
}

/** Un fichier appartient au corpus courant si sa version est la bonne. */
function isCurrentCorpus(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  try {
    const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')) as { v?: number };
    return parsed.v === CORPUS_VERSION;
  } catch {
    return false;
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

/* ------------------------------------------------------------------ */
/* Métadonnées                                                         */
/* ------------------------------------------------------------------ */

interface MetadataPayload {
  ruler?: Record<string, [string, string, string?]>;
  culture?: Record<string, [string, string, string?]>;
  religion?: Record<string, [string, string, string?]>;
  religionGeneral?: Record<string, [string, string, string?]>;
  provinces?: { features?: { properties?: { name?: string; wikiUrl?: string } | null }[] };
}

async function loadMetadata(rate: number): Promise<MetadataPayload> {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  if (fs.existsSync(METADATA_CACHE)) return readJson<MetadataPayload>(METADATA_CACHE, {});
  const payload = (await fetchJson(MIRROR_METADATA, rate)) as MetadataPayload;
  writeJson(METADATA_CACHE, payload);
  return payload;
}

function enwikiSlug(raw: string | undefined): string | null {
  if (!raw) return null;
  const match = /\/wiki\/(.+)$/.exec(raw);
  if (match?.[1]) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  }
  if (/^https?:/i.test(raw)) return null;
  return raw.trim() || null;
}

/* ------------------------------------------------------------------ */
/* Boucle                                                              */
/* ------------------------------------------------------------------ */

interface ItemRef {
  kind: 'province' | 'entity';
  key: string;
  name: string;
  enwiki: string;
  slug: string;
  extra: Record<string, unknown>;
}

async function mapLimit<T>(items: T[], limit: number, worker: (item: T, index: number) => Promise<void>): Promise<void> {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.max(1, limit) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item === undefined) return;
      await worker(item, index);
    }
  }));
}

function buildIndex(files: { kind: string; key: string; slug: string }[]): { provinces: Record<string, string>; entities: Record<string, string> } {
  const provinces: Record<string, string> = {};
  const entities: Record<string, string> = {};
  for (const file of files) {
    if (file.kind === 'province') provinces[file.key] = file.slug;
    else entities[file.key] = file.slug;
  }
  // La carte nomme les provinces par leur libellé (« Khazars ») alors que le
  // corpus les indexe par identifiant (« Khazaria »). On ajoute l'alias pour
  // que le survol et le lecteur retrouvent le même article.
  try {
    const metadata = JSON.parse(fs.readFileSync(METADATA_CACHE, 'utf8')) as {
      province?: Record<string, string>;
    };
    for (const [id, label] of Object.entries(metadata.province ?? {})) {
      const slug = provinces[id];
      if (slug && typeof label === 'string' && label.length > 0 && !provinces[label]) {
        provinces[label] = slug;
      }
    }
  } catch {
    // métadonnées absentes : index par identifiant seulement
  }
  return { provinces, entities };
}

/**
 * Le rapprochement est-il plausible ? On compare le nom Chronas aux titres des
 * articles de l'élément Wikidata retenu : sans un fragment commun d'au moins
 * six caractères, c'est un homonyme et on préfère « aucune page » à un article
 * faux (cas réel : la culture « Garjati » pointait sur une chanteuse).
 */
/** Distance d'édition bornée : suffit pour tolérer une coquille. */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 4) return 99;
  const previous = Array.from({ length: b.length + 1 }, (_value, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let last = previous[0] ?? 0;
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = previous[j] ?? 0;
      previous[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (previous[j - 1] ?? 0) + 1,
        last + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      last = current;
    }
  }
  return previous[b.length] ?? 99;
}

function plausibleMatch(name: string, titles: Record<string, string>, enwiki?: string): boolean {
  const target = normalizeAlias(name).replace(/-/g, '');
  if (target.length < 4) return true;
  // Le slug Chronas est une piste de plus, pas une preuve : le jeu de données
  // contient des slugs faux (« garjati » → « Aarya_Ambekar »). Il doit donc
  // lui aussi ressembler au libellé pour être retenu.
  if (enwiki) {
    const slug = normalizeAlias(enwiki.replace(/_/g, ' ')).replace(/-/g, '');
    if (slug.length >= 3 && closeMatch(target, slug)) return true;
  }
  for (const title of Object.values(titles)) {
    const candidate = normalizeAlias(title).replace(/-/g, '');
    // Un titre vide ferait réussir `includes` : on l'écarte explicitement.
    if (candidate.length < 3) continue;
    if (closeMatch(target, candidate)) return true;
  }
  return false;
}

/** Deux libellés désignent-ils plausiblement la même chose ? */
function closeMatch(target: string, candidate: string): boolean {
  if (candidate.length < 3) return false;
  if (candidate.includes(target) || target.includes(candidate)) return true;
  if (editDistance(target, candidate) <= Math.max(2, Math.floor(target.length * 0.25))) return true;
  // Plus long fragment commun : tolère « Petchénègues » / « Pechenegs ».
  let best = 0;
  for (let i = 0; i < target.length; i += 1) {
    for (let j = 0; j < candidate.length; j += 1) {
      let k = 0;
      while (target[i + k] && candidate[j + k] && target[i + k] === candidate[j + k]) k += 1;
      if (k > best) best = k;
    }
  }
  return best >= 6;
}

/** Normalise un nom : minuscules, sans accents, ponctuation réduite. */
function normalizeAlias(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Construit la table d'alias : tout nom sous lequel la carte peut désigner un
 * élément, dans n'importe quelle langue, vers son fichier du corpus.
 *
 * Deux fichiers :
 *   aliases.json.gz       — compact (~100 Ko) : identifiants, libellés, titre
 *                           de la source, titres français et anglais ;
 *   aliases-full.json.gz  — toutes les langues (~780 Ko), chargé seulement
 *                           quand le compact n'a pas suffi.
 */
function buildAliases(): { compact: number; full: number } {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) as {
    index: { provinces: Record<string, string>; entities: Record<string, string> };
  };
  const compact: Record<string, string> = {};
  const full: Record<string, string> = {};

  let conflicts = 0;
  const add = (key: string, slug: string): void => {
    if (!compact[key]) compact[key] = slug;
    else if (compact[key] !== slug) conflicts += 1;
    if (!full[key]) full[key] = slug;
  };

  for (const [id, slug] of Object.entries(manifest.index.provinces)) {
    add(`province:${normalizeAlias(id)}`, slug);
  }
  for (const [key, slug] of Object.entries(manifest.index.entities)) {
    add(normalizeAlias(key), slug);
    const [, id] = key.split(':');
    if (id) add(normalizeAlias(key), slug);
  }

  // Métadonnées Chronas : libellé et slug anglais de chaque élément.
  try {
    const metadata = JSON.parse(fs.readFileSync(METADATA_CACHE, 'utf8')) as Record<string, unknown>;
    const dimensions: Record<string, string> = {
      province: 'province', ruler: 'ruler', culture: 'culture',
      religion: 'religion', religionGeneral: 'religionGeneral',
    };
    for (const [metaKey, dimension] of Object.entries(dimensions)) {
      const data = metadata[metaKey];
      if (!data || typeof data !== 'object') continue;
      for (const [id, value] of Object.entries(data as Record<string, unknown>)) {
        const slug = dimension === 'province'
          ? manifest.index.provinces[id] ?? manifest.index.provinces[id]
          : manifest.index.entities[`${dimension}:${id}`];
        if (!slug) continue;
        const list = Array.isArray(value) ? value : [value];
        const label = typeof list[0] === 'string' ? list[0] : '';
        const englishSlug = typeof list[2] === 'string' ? list[2] : '';
        if (label) add(`${dimension}:${normalizeAlias(label)}`, slug);
        if (englishSlug) add(`${dimension}:${normalizeAlias(englishSlug.replace(/_/g, ' '))}`, slug);
      }
    }
  } catch {
    // métadonnées absentes : la table reste utile
  }

  // Noms internes des fichiers : nom, titre affiché, titre de la source.
  for (const [kind, dir] of [['province', PROVINCE_DIR], ['entity', ENTITY_DIR]] as const) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.endsWith('.json.gz')) continue;
      const file = path.join(dir, entry);
      try {
        const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')) as {
          name?: string; displayTitle?: string; source?: { title?: string; lang?: string };
          slug?: string;
        };
        const slug = parsed.slug ?? entry.replace('.json.gz', '');
        const dimension = kind === 'province' ? 'province' : slug.split('-')[0] ?? '';
        for (const value of [parsed.name, parsed.displayTitle, parsed.source?.title]) {
          if (typeof value === 'string' && value.length > 0) {
            add(`${dimension}:${normalizeAlias(value)}`, slug);
          }
        }
      } catch {
        // fichier illisible : ignoré
      }
    }
  }

  // Titres des sitelinks : français et anglais dans le compact, tout le reste
  // dans la table complète.
  try {
    const links = JSON.parse(fs.readFileSync(LINKS_CACHE, 'utf8')) as Record<string, { titles?: Record<string, string> }>;
    for (const [key, entry] of Object.entries(links)) {
      const [dimension, ...rest] = key.split(':');
      if (!dimension || rest.length === 0) continue;
      const slug = dimension === 'province'
        ? manifest.index.provinces[rest.join(':')]
        : manifest.index.entities[key];
      if (!slug) continue;
      for (const [lang, title] of Object.entries(entry.titles ?? {})) {
        const alias = `${dimension}:${normalizeAlias(title)}`;
        if (!full[alias]) full[alias] = slug;
        if (lang === 'fr' || lang === 'en') {
          if (!compact[alias]) compact[alias] = slug;
        }
      }
    }
  } catch {
    // cache de sitelinks absent : table partielle
  }

  const version = CORPUS_VERSION;
  savePlainGzip(path.join(OUT_DIR, 'aliases.json.gz'), { v: version, map: compact, conflicts });
  savePlainGzip(path.join(OUT_DIR, 'aliases-full.json.gz'), { v: version, map: full });
  return { compact: Object.keys(compact).length, full: Object.keys(full).length };
}

/** Écrit un JSON gzippé sans passer par le format des articles. */
function savePlainGzip(file: string, value: unknown): void {
  const raw = JSON.stringify(value);
  fs.writeFileSync(file, zlib.gzipSync(Buffer.from(raw, 'utf8'), { level: 9 }));
}


function rebuildManifest(): void {
  const files: { kind: 'province' | 'entity'; key: string; slug: string; sha: string; bytes: number; lang?: string; choice?: string }[] = [];
  const scan = (dir: string, kind: 'province' | 'entity'): void => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.endsWith('.json.gz')) continue;
      const full = path.join(dir, entry);
      const buffer = fs.readFileSync(full);
      const slug = entry.replace(/\.json\.gz$/, '');
      let key = slug;
      let lang: string | undefined;
      let choice: string | undefined;
      try {
        const parsed = JSON.parse(zlib.gunzipSync(buffer).toString('utf8')) as {
          v?: number; name?: string; kind?: string; id?: string; source?: { lang?: string; choice?: string };
        };
        // Un fichier d'une ancienne version est un vestige : il ne doit pas
        // entrer dans l'index (ni être publié).
        if (parsed.v !== CORPUS_VERSION) continue;
        key = kind === 'province' ? (parsed.name ?? slug) : `${parsed.kind ?? ''}:${parsed.id ?? ''}`;
        lang = parsed.source?.lang;
        choice = parsed.source?.choice;
      } catch {
        key = slug;
      }
      files.push({
        kind,
        key,
        slug,
        sha: crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12),
        bytes: buffer.length,
        ...(lang ? { lang } : {}),
        ...(choice ? { choice } : {}),
      });
    }
  };
  scan(PROVINCE_DIR, 'province');
  scan(ENTITY_DIR, 'entity');

  const byLang: Record<string, number> = {};
  const byChoice: Record<string, number> = {};
  for (const file of files) {
    if (file.lang) byLang[file.lang] = (byLang[file.lang] ?? 0) + 1;
    if (file.choice) byChoice[file.choice] = (byChoice[file.choice] ?? 0) + 1;
  }

  const manifest = {
    version: CORPUS_VERSION,
    builtAt: new Date().toISOString(),
    counts: {
      provinces: files.filter((file) => file.kind === 'province').length,
      entities: files.filter((file) => file.kind === 'entity').length,
    },
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    languages: byLang,
    choices: byChoice,
    index: buildIndex(files),
    files: files.map(({ kind, slug, sha, bytes, lang, choice }) => ({ kind, slug, sha, bytes, lang, choice })),
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest)}\n`);
  process.stdout.write(
    `manifeste v${String(CORPUS_VERSION)} : ${String(files.length)} fichiers, `
    + `${(manifest.bytes / 1048576).toFixed(1)} Mo gz\n`,
  );
}

const WITNESSES = ['Dauphiné', 'Karaman', 'Mazandaran', 'Lappi', 'Togdheer', 'Nenets', 'Picardie'];

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.manifestOnly) {
    rebuildManifest();
    return;
  }

  const metadata = await loadMetadata(options.rate);
  const provinceWiki = new Map<string, string>();
  const provinceNames: string[] = [];
  for (const feature of metadata.provinces?.features ?? []) {
    const name = feature.properties?.name;
    if (!name) continue;
    provinceNames.push(name);
    const slug = enwikiSlug(feature.properties?.wikiUrl);
    if (slug) provinceWiki.set(name, slug);
  }

  const entityEntries: { key: string; kind: string; id: string; name: string; enwiki: string; slug: string }[] = [];
  for (const kind of ['ruler', 'culture', 'religion', 'religionGeneral'] as const) {
    for (const [id, value] of Object.entries(metadata[kind] ?? {})) {
      entityEntries.push({
        key: `${kind}:${id}`,
        kind,
        id,
        name: value[0] || id,
        enwiki: enwikiSlug(value[2]) ?? '',
        // Un fichier par identifiant Chronas : deux entités peuvent partager
        // le même article anglais (« celts », « outline_of_culture ») et
        // s'écrasaient mutuellement.
        slug: `${kind === 'religionGeneral' ? 'foi' : kind}-${slugify(id)}`,
      });
    }
  }

  let items: ItemRef[] = [];
  if (options.only !== 'entities') {
    items = items.concat(provinceNames.map((name) => ({
      kind: 'province' as const,
      key: name,
      name,
      enwiki: provinceWiki.get(name) ?? '',
      slug: slugify(name),
      extra: {},
    })));
  }
  if (options.only !== 'provinces') {
    items = items.concat(entityEntries.map((entry) => ({
      kind: 'entity' as const,
      key: entry.key,
      name: entry.name,
      enwiki: entry.enwiki,
      slug: entry.slug,
      extra: { kind: entry.kind, id: entry.id },
    })));
  }
  if (options.witness) {
    const wanted = new Set(WITNESSES.map((name) => slugify(name)));
    items = items.filter((item) => wanted.has(slugify(item.name)) || wanted.has(item.slug));
  }
  if (options.limit > 0) items = items.slice(0, options.limit);

  let pending = items.filter((item) => {
    if (options.force) return true;
    const file = path.join(item.kind === 'province' ? PROVINCE_DIR : ENTITY_DIR, `${item.slug}.json.gz`);
    return !isCurrentCorpus(file);
  });
  if (options.max > 0 && pending.length > options.max) pending = pending.slice(0, options.max);

  process.stdout.write(`corpus v${String(CORPUS_VERSION)} — ${String(items.length)} items, ${String(pending.length)} à produire\n`);

  /* ---- Passe A : QID, pays, sitelinks ---- */
  const links = readJson<Record<string, { qid: string | null; country: string | null; titles: Record<string, string> }>>(LINKS_CACHE, {});
  const countries = readJson<Record<string, string[]>>(COUNTRIES_CACHE, {});
  const languages = readJson<Record<string, string>>(LANGUAGES_CACHE, {});
  const sizes = readJson<Record<string, Record<string, number>>>(LENGTHS_CACHE, {});

  // Une entrée sans le champ `country` vient du corpus v2 : elle est refaite.
  const toResolve = pending.filter((item) => {
    const entry = links[item.key];
    if (!entry || !('country' in entry)) return true;
    // Un item sans QID ou sans aucun article doit être retenté (nouveau repli),
    // et un lien incohérent est réexaminé pour être écarté.
    if (entry.qid === null || Object.keys(entry.titles ?? {}).length === 0) return true;
    return !plausibleMatch(item.name, entry.titles ?? {}, item.enwiki);
  });
  let resolved = 0;
  await mapLimit(toResolve, options.concurrency, async (item) => {
    try {
      // Le slug enwiki peut être faux ou absent : le nom prend le relais.
      let qid = item.enwiki ? await qidFromEnwiki(item.enwiki, options.rate) : null;
      if (!qid) qid = await qidByName(item.name, options.rate);
      // Dernier recours : l'identifiant Chronas peut être plus juste que le nom.
      const chronasId = item.key.includes(':') ? item.key.split(':').slice(1).join(':') : '';
      if (!qid && chronasId.length > 2 && chronasId !== item.name) {
        qid = await qidByName(chronasId, options.rate);
      }
      const data = qid ? await entityData(qid, options.rate) : { titles: {}, country: null };
      const coherent = qid !== null
        && Object.keys(data.titles).length > 0
        && plausibleMatch(item.name, data.titles, item.enwiki);
      // Rappel : sans repli fiable, on garde « aucune page » plutôt qu'un lien faux.
      links[item.key] = coherent
        ? { qid, country: data.country, titles: data.titles }
        : { qid: null, country: null, titles: {} };
      // Un cache vide vient d'un ancien bug (P424 lu comme une entité).
      if (data.country && (countries[data.country] === undefined || countries[data.country]?.length === 0)) {
        countries[data.country] = await countryLanguages(data.country, options.rate, languages);
        writeJson(LANGUAGES_CACHE, languages);
      }
    } catch {
      links[item.key] = { qid: null, country: null, titles: {} };
    }
    resolved += 1;
    if (resolved % 50 === 0) {
      writeJson(LINKS_CACHE, links);
      writeJson(COUNTRIES_CACHE, countries);
      process.stdout.write(`  sitelinks ${String(resolved)}/${String(toResolve.length)}\n`);
    }
  });
  writeJson(LINKS_CACHE, links);
  writeJson(COUNTRIES_CACHE, countries);

  /* ---- Passe B : longueurs, pour toutes les langues présentes ---- */
  const everyLanguage = [...new Set(
    pending.flatMap((item) => Object.keys(links[item.key]?.titles ?? {})),
  )].sort();
  process.stdout.write(`  langues à mesurer : ${String(everyLanguage.length)}\n`);
  for (const lang of everyLanguage) {
    const bucket = (sizes[lang] ??= {});
    const titles = [...new Set(pending.map((item) => links[item.key]?.titles[lang]).filter((title): title is string => typeof title === 'string'))]
      .filter((title) => bucket[title] === undefined);
    if (titles.length === 0) continue;
    for (const batch of chunk(titles, 50)) {
      try {
        const measured = await lengths(lang, batch, options.rate);
        for (const [title, bytes] of measured) bucket[title] = bytes;
      } catch {
        // langue indisponible : ignorée
      }
    }
    writeJson(LENGTHS_CACHE, sizes);
    process.stdout.write(`  longueurs ${lang} : ${String(Object.keys(bucket).length)}\n`);
  }

  /* ---- Passe C : choix de langue, extraction, assainissement ---- */
  const files: { kind: 'province' | 'entity'; key: string; slug: string; sha: string; bytes: number }[] = [];
  const report: Record<string, unknown>[] = [];
  let done = 0;

  await mapLimit(pending, options.concurrency, async (item) => {
    const dir = item.kind === 'province' ? PROVINCE_DIR : ENTITY_DIR;
    const file = path.join(dir, `${item.slug}.json.gz`);
    try {
      const entry = links[item.key] ?? { qid: null, country: null, titles: {} };
      const localLanguages = entry.country ? (countries[entry.country] ?? []) : [];

      const available = Object.entries(entry.titles)
        .map(([lang, title]) => ({ lang, title, bytes: sizes[lang]?.[title] ?? 0 }))
        .filter((candidate) => candidate.bytes > 0);

      // Règle unique : l'article le plus fourni gagne. La langue du pays n'est
      // retenue que si elle est à égalité ; le français n'a aucun privilège —
      // il n'arrive que par la traduction à l'écran.
      const sorted = [...available].sort((a, b) => b.bytes - a.bytes);
      const richest = sorted[0] ? plausibleWinner(sorted[0], available, localLanguages) : sorted[0];
      const localBest = available
        .filter((candidate) => localLanguages.includes(candidate.lang))
        .sort((a, b) => b.bytes - a.bytes)[0];

      let choice: 'local' | 'longest' | 'empty' = 'empty';
      let winner: { lang: string; title: string; bytes: number } | null = null;
      if (richest && richest.bytes > 0) {
        winner = localBest && localBest.bytes === richest.bytes ? localBest : richest;
        choice = winner.lang && localLanguages.includes(winner.lang) ? 'local' : 'longest';
      }

      if (!winner) {
        saveGzip(file, { v: CORPUS_VERSION, status: 'empty', name: item.name, slug: item.slug, ...item.extra });
        report.push({
          name: item.name,
          status: 'empty',
          qid: entry.qid,
          reason: entry.qid === null ? 'aucun QID' : 'aucun article mesurable',
          localLanguages,
          candidates: available.length,
        });
        done += 1;
        return;
      }

      // Même langue gagnante qu'avant : on réutilise l'article déjà extrait,
      // sans retélécharger ni réassainir. Seule la version et le décompte des
      // langues comparées changent.
      const reused = reuseExisting(file, winner.lang, winner.title, available.length, {
        status: 'ok',
        name: item.name,
        slug: item.slug,
        ...item.extra,
      });
      if (reused) {
        files.push({ kind: item.kind, key: item.key, slug: item.slug, sha: reused.sha, bytes: reused.bytes });
        report.push({
          name: item.name,
          lang: winner.lang,
          choice,
          bytes: reused.bytes,
          reused: true,
          localLanguages,
        });
        done += 1;
        if (done % 25 === 0) {
          process.stdout.write(`  ${String(done)}/${String(pending.length)} (réutilisés)\n`);
        }
        return;
      }

      const raw = await parseArticle(winner.lang, winner.title, options.rate);
      if (!raw) {
        saveGzip(file, { status: 'empty', name: item.name, slug: item.slug, ...item.extra });
        done += 1;
        return;
      }

      const cleaned = sanitizeArticle(raw, winner.lang);
      const frTitle = entry.titles['fr'];
      const result = saveGzip(file, {
        v: CORPUS_VERSION,
        status: 'ok',
        name: item.name,
        slug: item.slug,
        ...item.extra,
        displayTitle: frTitle ?? winner.title,
        source: {
          lang: winner.lang,
          title: winner.title,
          url: `https://${winner.lang}.wikipedia.org/wiki/${encodeURIComponent(winner.title.replace(/ /g, '_'))}`,
          bytes: winner.bytes,
          choice,
          localLanguages,
          candidates: available.length,
        },
        stats: {
          chars: cleaned.chars,
          images: cleaned.images,
          tables: cleaned.tables,
          links: cleaned.links,
        },
        html: cleaned.html,
      });

      files.push({ kind: item.kind, key: item.key, slug: item.slug, sha: result.sha, bytes: result.bytes });
      report.push({
        name: item.name,
        lang: winner.lang,
        choice,
        bytes: result.bytes,
        chars: cleaned.chars,
        images: cleaned.images,
        tables: cleaned.tables,
        links: cleaned.links,
        localLanguages,
      });
      done += 1;
      if (done % 5 === 0 || done === pending.length) {
        process.stdout.write(`  ${String(done)}/${String(pending.length)} ${choice} ${winner.lang} ${item.name}\n`);
      }
    } catch (error) {
      process.stderr.write(`  ✗ ${item.name}: ${String(error)}\n`);
      done += 1;
    }
  });

  if (options.witness) {
    process.stdout.write(`\n— témoins —\n${JSON.stringify(report, null, 1)}\n`);
  }
  rebuildManifest();
  const aliases = buildAliases();
  process.stdout.write(
    `alias : ${String(aliases.compact)} compact, ${String(aliases.full)} toutes langues\n`,
  );
  process.stdout.write(`terminé : ${String(files.length)} fichiers écrits\n`);
}

void main();
