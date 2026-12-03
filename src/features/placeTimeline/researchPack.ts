/**
 * Corpus de recherche : articles Wikipédia pré-extraits, servis en gzip par
 * `research/` (généré par `scripts/build-research.ts`).
 *
 * Un seul fichier par province à l'ouverture ; la prose d'une entité n'est
 * chargée que si l'utilisateur la demande. Tout est mis en cache (Cache API
 * quand il existe) pour rester disponible hors ligne.
 */

export interface ResearchSection {
  h: string;
  paras: string[];
}

export interface ResearchRun { t: string; href?: string }

export type ResearchBlock =
  | { t: 'h2'; text: string }
  | { t: 'p'; runs: ResearchRun[] }
  | { t: 'ul'; items: ResearchRun[][] }
  | { t: 'img'; src: string; alt?: string; caption?: string };

export interface ResearchSource {
  lang: string;
  title: string;
  url: string;
  bytes?: number;
  /** Pourquoi cette langue : langue locale, page la plus longue, ou vide. */
  choice?: 'local' | 'longest' | 'empty';
  localLanguages?: string[];
  /** Langues comparées quand la version locale était trop faible. */
  candidates?: number;
}

export interface ResearchStats {
  chars: number;
  images: number;
  tables: number;
  links: number;
}

/** Article français du même sujet, quand il existe mais qu'il est plus court. */
export interface FrenchAlternative {
  title: string;
  url: string;
  bytes?: number;
}

export interface ResearchEvent {
  year: number;
  title: string;
  qid?: string;
  url: string;
}

export interface ResearchWiki {
  title: string;
  url: string;
  license: string;
}

export interface ProvinceResearch {
  status: 'ok' | 'unresolved' | 'failed';
  name: string;
  slug?: string;
  /** Titre affiché : français exact ou traduction du titre source. */
  displayTitle?: string;
  resolution?: 'exact' | 'approximate';
  wiki?: ResearchWiki;
  qid?: string | null;
  intro?: string;
  sections?: ResearchSection[];
  /** Corpus v3 : corps d'article assaini, prêt à rendre. */
  html?: string;
  stats?: ResearchStats;
  /** Corpus v2 : blocs structurés (texte, liens, images). */
  blocks?: ResearchBlock[];
  source?: ResearchSource;
  translated?: boolean;
  translation?: { engine: string; via: string; quality: string };
  truncated?: boolean;
  frenchAlternative?: FrenchAlternative;
  events?: ResearchEvent[];
}

export interface EntityResearch {
  status: 'ok' | 'unresolved' | 'failed';
  kind: string;
  displayTitle?: string;
  id: string;
  name: string;
  label?: string;
  wiki?: ResearchWiki;
  qid?: string | null;
  intro?: string;
  sections?: ResearchSection[];
  blocks?: ResearchBlock[];
  html?: string;
  stats?: ResearchStats;
  source?: ResearchSource;
  translated?: boolean;
  translation?: { engine: string; via: string; quality: string };
  truncated?: boolean;
  frenchAlternative?: FrenchAlternative;
}

export interface ResearchManifest {
  version: number;
  builtAt?: string;
  counts: { provinces: number; entities: number; provincesResolved: number; entitiesResolved: number };
  index?: {
    provinces?: Record<string, string>;
    entities?: Record<string, string>;
  };
}

/** Le nom porte la version du corpus : un nouveau corpus invalide l'ancien. */
const CACHE_NAME = 'vectemporel-research-v11';
const memory = new Map<string, unknown>();
let manifestPromise: Promise<ResearchManifest | null> | null = null;

function base(): string {
  return new URL('research/', document.baseURI).toString();
}

/**
 * Lit le corps d'un fichier `.json.gz`.
 *
 * Un serveur peut annoncer `Content-Encoding: gzip` et laisser le navigateur
 * décompresser : on regarde donc la signature, au lieu de supposer.
 */
async function parseBody(response: Response): Promise<unknown> {
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const isGzip = bytes.length > 1 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!isGzip) return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream indisponible');
  }
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  const text = await new Response(stream).text();
  return JSON.parse(text) as unknown;
}

async function fetchJsonGz(path: string, version?: number): Promise<unknown> {
  const key = `research/${path}`;
  // La version du corpus entre dans l'URL : un nouveau corpus contourne
  // proprement les caches HTTP et Cache API.
  const query = version ? `?v=${String(version)}` : '';
  if (memory.has(key)) return memory.get(key);

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(base() + path + query);
      if (hit) {
        const value = await parseBody(hit.clone());
        memory.set(key, value);
        return value;
      }
    } catch {
      // Cache indisponible : on continue en réseau.
    }
  }

  const response = await fetch(base() + path + query);
  if (!response.ok) return null;
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(base() + path + query, response.clone());
    } catch {
      // Quota : on garde seulement le cache mémoire.
    }
  }
  const value = await parseBody(response.clone());
  memory.set(key, value);
  return value;
}

let corpusVersion = 0;

let loadedManifest: ResearchManifest | null = null;

/**
 * Disponibilité d'un article, sans réseau : vrai si le manifeste déjà chargé
 * connaît la province, ou si son fichier est en mémoire.
 */
export function hasProvinceArticle(name: string): boolean {
  if (!name) return false;
  if (aliases.compact?.[`province:${normalizeName(name)}`]) return true;
  if (loadedManifest?.index?.provinces?.[name]) return true;
  return memory.has(`provinces/${slugifyName(name)}.json.gz`);
}

/** Charge le manifeste en avance, pour que les survols connaissent le corpus. */
export function warmResearchManifest(): void {
  void loadResearchManifest();
}

/** Version du corpus chargée (0 tant que le manifeste n'est pas lu). */
export function getCorpusVersion(): number {
  return corpusVersion;
}

export async function loadResearchManifest(): Promise<ResearchManifest | null> {
  manifestPromise ??= fetch(new URL('research/manifest.json', document.baseURI).toString())
    .then((response) => (response.ok ? (response.json() as Promise<ResearchManifest>) : null))
    .catch(() => null);
  const manifest = await manifestPromise;
  // Un échec ne doit pas être définitif : le prochain appel réessaiera.
  if (manifest === null) manifestPromise = null;
  else {
    corpusVersion = manifest.version;
    loadedManifest = manifest;
  }
  return manifest;
}

export function slugifyName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Article d'une province, ou `null` si le corpus n'en a pas. */
export async function getProvinceResearch(name: string): Promise<ProvinceResearch | null> {
  const manifest = await loadResearchManifest();
  const map = await loadAliases();
  const slug = map[`province:${normalizeName(name)}`]
    ?? manifest?.index?.provinces?.[name]
    ?? slugifyName(name);
  try {
    const value = await fetchJsonGz(`provinces/${slug}.json.gz`, manifest?.version);
    if (!value || typeof value !== 'object') return null;
    const research = value as ProvinceResearch;
    return research.status === 'ok' ? research : null;
  } catch {
    return null;
  }
}

type AliasMap = Record<string, string>;

const aliases = { compact: null as AliasMap | null, full: null as AliasMap | null };
let aliasesPromise: Promise<AliasMap> | null = null;
let fullAliasesPromise: Promise<AliasMap> | null = null;

/** Table compacte : identifiants, libellés, titres français et anglais. */
async function loadAliases(): Promise<AliasMap> {
  aliasesPromise ??= (async (): Promise<AliasMap> => {
    const manifest = await loadResearchManifest();
    const payload = await fetchJsonGz('aliases.json.gz', manifest?.version) as { map?: AliasMap } | null;
    aliases.compact = payload?.map ?? {};
    return aliases.compact;
  })();
  return aliasesPromise;
}

/** Table complète, toutes langues : chargée seulement après un échec du compact. */
async function loadFullAliases(): Promise<AliasMap> {
  fullAliasesPromise ??= (async (): Promise<AliasMap> => {
    const manifest = await loadResearchManifest();
    const payload = await fetchJsonGz('aliases-full.json.gz', manifest?.version) as { map?: AliasMap } | null;
    aliases.full = payload?.map ?? {};
    return aliases.full;
  })();
  return fullAliasesPromise;
}

/** Charge la table compacte en avance, sans bloquer le rendu. */
export function warmAliases(): void {
  void loadAliases();
}

/** Normalise un nom pour retrouver une entrée quel que soit son orthographe. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Résout l'article d'une entité quelle que soit la façon dont on la nomme :
 * identifiant Chronas, libellé français, titre anglais ou titre d'origine.
 * L'index porte ces alias pour chaque entité.
 */
export function resolveEntitySlug(kind: string, id?: string | null, name?: string | null): string | undefined {
  const map = aliases.compact;
  const index = loadedManifest?.index?.entities;
  const tries = [id, name].filter((value): value is string => typeof value === 'string' && value.length > 0);
  for (const value of tries) {
    if (map) {
      const alias = map[`${kind}:${normalizeName(value)}`];
      if (alias) return alias;
    }
    if (index) {
      const direct = index[`${kind}:${value}`];
      if (direct) return direct;
    }
  }
  return undefined;
}

/** Même résolution, en interrogeant la table complète si le compact a échoué. */
async function resolveEntitySlugDeep(kind: string, id?: string | null, name?: string | null): Promise<string | undefined> {
  const quick = resolveEntitySlug(kind, id, name);
  if (quick) return quick;
  await loadAliases();
  const afterCompact = resolveEntitySlug(kind, id, name);
  if (afterCompact) return afterCompact;
  const map = await loadFullAliases();
  for (const value of [id, name]) {
    if (typeof value !== 'string' || value.length === 0) continue;
    const alias = map[`${kind}:${normalizeName(value)}`];
    if (alias) return alias;
  }
  return undefined;
}

export type PageVerdict = 'ok' | 'empty' | 'unknown';

/**
 * Verdict du corpus pour une entité : article présent, aucune page (vérifié au
 * build), ou entité inconnue du corpus.
 */
export async function getEntityVerdict(kind: string, id: string, name?: string): Promise<PageVerdict> {
  const manifest = await loadResearchManifest();
  const slug = await resolveEntitySlugDeep(kind, id, name);
  if (!slug) return 'unknown';
  try {
    const value = await fetchJsonGz(`entities/${slug}.json.gz`, manifest?.version) as { status?: string } | null;
    if (!value) return 'unknown';
    return value.status === 'ok' ? 'ok' : 'empty';
  } catch {
    return 'unknown';
  }
}

/** Même verdict pour une province. */
export async function getProvinceVerdict(name: string): Promise<PageVerdict> {
  const manifest = await loadResearchManifest();
  const map = await loadAliases();
  const slug = map[`province:${normalizeName(name)}`] ?? manifest?.index?.provinces?.[name];
  if (!slug) return 'unknown';
  try {
    const value = await fetchJsonGz(`provinces/${slug}.json.gz`, manifest?.version) as { status?: string } | null;
    if (!value) return 'unknown';
    return value.status === 'ok' ? 'ok' : 'empty';
  } catch {
    return 'unknown';
  }
}

/** L'entité a-t-elle un article dans le corpus, quel que soit son nom ? */
export function hasEntityArticle(kind: string, id?: string | null, name?: string | null): boolean {
  return resolveEntitySlug(kind, id, name) !== undefined;
}

/** Article d'une entité, ou `null` si le corpus n'en a pas. */
export async function getEntityResearch(kind: string, id: string, name?: string): Promise<EntityResearch | null> {
  const manifest = await loadResearchManifest();
  const slug = await resolveEntitySlugDeep(kind, id, name);
  if (!slug) return null;
  try {
    const value = await fetchJsonGz(`entities/${slug}.json.gz`, manifest?.version);
    if (!value || typeof value !== 'object') return null;
    const research = value as EntityResearch;
    return research.status === 'ok' ? research : null;
  } catch {
    return null;
  }
}

/** Vide les caches (réglages et tests). */
export async function clearResearchCache(): Promise<void> {
  memory.clear();
  aliases.compact = null;
  aliases.full = null;
  aliasesPromise = null;
  fullAliasesPromise = null;
  manifestPromise = null;
  loadedManifest = null;
  if (typeof caches !== 'undefined') {
    try {
      await caches.delete(CACHE_NAME);
    } catch {
      // ignoré
    }
  }
}
