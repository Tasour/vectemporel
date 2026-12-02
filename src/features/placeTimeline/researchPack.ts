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
  resolution?: 'exact' | 'approximate';
  wiki?: ResearchWiki;
  qid?: string | null;
  intro?: string;
  sections?: ResearchSection[];
  events?: ResearchEvent[];
}

export interface EntityResearch {
  status: 'ok' | 'unresolved' | 'failed';
  kind: string;
  id: string;
  name: string;
  label?: string;
  wiki?: ResearchWiki;
  qid?: string | null;
  intro?: string;
  sections?: ResearchSection[];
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

const CACHE_NAME = 'vectemporel-research-v1';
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

async function fetchJsonGz(path: string): Promise<unknown> {
  const key = `research/${path}`;
  if (memory.has(key)) return memory.get(key);

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(base() + path);
      if (hit) {
        const value = await parseBody(hit.clone());
        memory.set(key, value);
        return value;
      }
    } catch {
      // Cache indisponible : on continue en réseau.
    }
  }

  const response = await fetch(base() + path);
  if (!response.ok) return null;
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(base() + path, response.clone());
    } catch {
      // Quota : on garde seulement le cache mémoire.
    }
  }
  const value = await parseBody(response.clone());
  memory.set(key, value);
  return value;
}

export async function loadResearchManifest(): Promise<ResearchManifest | null> {
  manifestPromise ??= fetch(new URL('research/manifest.json', document.baseURI).toString())
    .then((response) => (response.ok ? (response.json() as Promise<ResearchManifest>) : null))
    .catch(() => null);
  return manifestPromise;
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
  const slug = manifest?.index?.provinces?.[name] ?? slugifyName(name);
  try {
    const value = await fetchJsonGz(`provinces/${slug}.json.gz`);
    if (!value || typeof value !== 'object') return null;
    const research = value as ProvinceResearch;
    return research.status === 'ok' ? research : null;
  } catch {
    return null;
  }
}

/** Article d'une entité, ou `null` si le corpus n'en a pas. */
export async function getEntityResearch(kind: string, id: string): Promise<EntityResearch | null> {
  const manifest = await loadResearchManifest();
  const key = `${kind}:${id}`;
  const slug = manifest?.index?.entities?.[key];
  if (!slug) return null;
  try {
    const value = await fetchJsonGz(`entities/${slug}.json.gz`);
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
  manifestPromise = null;
  if (typeof caches !== 'undefined') {
    try {
      await caches.delete(CACHE_NAME);
    } catch {
      // ignoré
    }
  }
}
