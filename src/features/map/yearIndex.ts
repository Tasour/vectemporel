/**
 * Index des changements visuels par année.
 *
 * La carte ne change pas à chaque année : entre deux événements, les teintes
 * des provinces sont identiques. Cet index, construit au build
 * (`scripts/build-year-index.mjs`), donne pour chaque dimension de couleur les
 * intervalles d'années où rien ne bouge. Le pilote d'année s'en sert pour
 * **ne rien charger** quand la frise avance dans le vide.
 *
 * Principe de sûreté : tant que l'index n'est pas chargé, on répond « ça
 * change » — jamais l'inverse.
 */

export type YearDimension = 'all' | 'ruler' | 'culture' | 'religion' | 'population';

type Range = [number, number];

interface YearIndex {
  from: number;
  to: number;
  dimensions: Record<string, Range[]>;
}

let index: YearIndex | null = null;
let loading: Promise<void> | null = null;

function base(): string {
  return typeof document !== 'undefined' ? document.baseURI : 'http://localhost/';
}

async function decompress(buffer: ArrayBuffer): Promise<string> {
  if (typeof DecompressionStream === 'undefined') return new TextDecoder().decode(buffer);
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

/** Charge l'index une seule fois ; les échecs laissent le comportement d'avant. */
export function loadYearIndex(): Promise<void> {
  loading ??= (async () => {
    try {
      const response = await fetch(new URL('api/v1/areas/index.json.gz', base()).toString());
      if (!response.ok) return;
      const text = await decompress(await response.arrayBuffer());
      const parsed = JSON.parse(text) as YearIndex;
      // Un index vide ne remplace pas le comportement par défaut.
      if (Object.keys(parsed.dimensions).length > 0) index = parsed;
    } catch {
      // Index indisponible : on chargera chaque année, comme avant.
    }
  })();
  return loading;
}

/** L'index est-il prêt ? (les tests et les mesures s'en servent) */
export function isYearIndexReady(): boolean {
  return index !== null;
}

/** Intervalle contenant l'année, ou `null` si l'index ne couvre pas l'année. */
function rangeAt(year: number, dimension: YearDimension): Range | null {
  const list = index?.dimensions[dimension];
  if (!list || list.length === 0) return null;
  let low = 0;
  let high = list.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const range = list[middle];
    if (!range) return null;
    if (year < range[0]) high = middle - 1;
    else if (year > range[1]) low = middle + 1;
    else return range;
  }
  return null;
}

/**
 * Deux années affichent-elles la même carte pour cette dimension ?
 * `true` par défaut quand l'index est absent : on ne saute jamais un chargement
 * sur une supposition.
 */
export function hasVisualChange(from: number, to: number, dimension: YearDimension): boolean {
  if (from === to) return false;
  const a = rangeAt(from, dimension);
  const b = rangeAt(to, dimension);
  if (!a || !b) return true;
  return a[0] !== b[0];
}

/** Première année de l'intervalle courant : son contenu est identique. */
export function segmentStart(year: number, dimension: YearDimension): number {
  return rangeAt(year, dimension)?.[0] ?? year;
}
