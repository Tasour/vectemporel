/**
 * Projection géographique → écran pour la carte de survol.
 *
 * La carte MapLibre est la seule à savoir où tombe un point du globe à l'écran
 * (projection, zoom, rotation). On lui demande donc, à chaque image, la
 * position du point d'ancrage — la carte de survol et sa ligne de rappel
 * restent ainsi collées au lieu pendant un zoom ou un déplacement.
 */

interface MapLike {
  project: (lngLat: [number, number]) => { x: number; y: number };
}

let getMap: (() => MapLike | null) | null = null;

/** Enregistre la carte courante (appelé au montage de MapView). */
export function registerMapProjection(getter: () => MapLike | null): void {
  getMap = getter;
}

/** Position écran d'un point géographique, ou `null` si la carte est absente. */
export function screenPointFor(lng: number, lat: number): { x: number; y: number } | null {
  if (!getMap) return null;
  const map = getMap();
  if (!map) return null;
  try {
    const point = map.project([lng, lat]);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    return { x: point.x, y: point.y };
  } catch {
    return null;
  }
}
