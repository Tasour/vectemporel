/**
 * Séries d'aire par entité (surface totale de ses provinces, par année).
 *
 * Fichier `api/v1/entity-areas.json.gz`, en escalier : on ne garde que les
 * années où la surface change. Chargé à la première frise, gardé en mémoire
 * puis servi par le service worker.
 */

interface EntityAreasFile {
  v: number;
  e: Record<string, [number, number][]>;
}

export type AreaSeries = [number, number][];

let cache: EntityAreasFile | null = null;
let pending: Promise<EntityAreasFile | null> | null = null;

function base(): string {
  return new URL(document.baseURI).pathname.endsWith('/')
    ? document.baseURI
    : document.baseURI.replace(/[^/]*$/, '');
}

async function decompress(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  // Le service worker peut renvoyer le JSON déjà décompressé.
  if (bytes[0] === 0x7b) return new TextDecoder().decode(bytes);
  if (typeof DecompressionStream === 'undefined') return new TextDecoder().decode(bytes);
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

/**
 * Vide le cache mémoire. Réservé aux tests : sans cela, un premier chargement
 * réussi masque les scénarios d'échec suivants.
 */
export function resetEntityAreasCache(): void {
  cache = null;
  pending = null;
}

/** Charge (une fois) le fichier des aires. `null` si indisponible. */
export async function ensureEntityAreas(): Promise<EntityAreasFile | null> {
  if (cache) return cache;
  if (pending) return pending;
  pending = (async () => {
    try {
      const response = await fetch(new URL('api/v1/entity-areas.json.gz', base()).toString());
      if (!response.ok) return null;
      const text = await decompress(await response.arrayBuffer());
      const parsed = JSON.parse(text) as EntityAreasFile;
      if (Object.keys(parsed.e).length === 0) return null;
      cache = parsed;
      return parsed;
    } catch {
      return null;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/** Séries des entités demandées (`dimension:id`), sans les absentes. */
export function pickAreaSeries(keys: string[]): Record<string, AreaSeries> {
  if (!cache) return {};
  const out: Record<string, AreaSeries> = {};
  for (const key of keys) {
    const series = cache.e[key];
    if (series && series.length > 0) out[key] = series;
  }
  return out;
}
