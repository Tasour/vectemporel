/**
 * Position de lecture par bloc, conservée localement.
 *
 * Une page Wikipédia peut faire plusieurs écrans : rouvrir un bloc doit
 * ramener là où on s'était arrêté, pas en haut. On stocke un **ratio**
 * (0–1) plutôt qu'un nombre de pixels : la largeur, la police et la taille
 * du texte changent la hauteur, le ratio reste juste.
 */

const PREFIX = 'vectemporel-lecture-v1:';

type Positions = Record<string, { ratio: number; at: number }>;

function key(slug: string): string {
  return `${PREFIX}${slug}`;
}

function readAll(slug: string): Positions {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(key(slug));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Positions) : {};
  } catch {
    return {};
  }
}

/** Ratio de lecture mémorisé pour un bloc, ou 0. */
export function readingRatio(slug: string, blockId: string): number {
  const entry = readAll(slug)[blockId];
  if (!entry || typeof entry.ratio !== 'number') return 0;
  return Math.min(1, Math.max(0, entry.ratio));
}

/** Enregistre la position ; un ratio proche de 0 ou 1 n'a pas besoin d'être
 *  conservé finement, on garde la valeur telle quelle pour rester honnête. */
export function saveReadingRatio(slug: string, blockId: string, ratio: number): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const all = readAll(slug);
    all[blockId] = { ratio: Math.min(1, Math.max(0, ratio)), at: Date.now() };
    localStorage.setItem(key(slug), JSON.stringify(all));
  } catch {
    // Quota plein ou navigation privée : la lecture reste possible, sans reprise.
  }
}

/** Ratio d'une zone défilante (0 = haut, 1 = bas). */
export function ratioOf(element: { scrollTop: number; scrollHeight: number; clientHeight: number }): number {
  const span = element.scrollHeight - element.clientHeight;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, element.scrollTop / span));
}
