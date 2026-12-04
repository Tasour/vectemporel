/**
 * Pont vers la carte MapLibre pour la carte de survol.
 *
 * Le point d'annotation est collé à la **surface du globe**, pas au pixel :
 * on demande à la carte quel point géographique se trouve sous le curseur
 * (`unproject`), puis où ce point se projette à l'écran (`project`). Tant que
 * la carte ne bouge pas, ces deux opérations s'annulent et le point suit le
 * curseur au pixel ; dès qu'on fait tourner ou glisser la sphère, le point
 * reste sur le même lieu du monde.
 */

interface MapLike {
  project: (lngLat: [number, number]) => { x: number; y: number };
  unproject: (point: [number, number]) => { lng: number; lat: number };
  getCanvas: () => HTMLCanvasElement;
}

let getMap: (() => MapLike | null) | null = null;

/** Enregistre la carte courante (appelé au montage de MapView). */
export function registerMapProjection(getter: () => MapLike | null): void {
  getMap = getter;
}

/**
 * Point géographique sous un pixel **de l'écran** (clientX/clientY).
 *
 * `unproject` attend des coordonnées relatives au canevas : sans retirer le
 * décalage du canevas, le point se posait à côté du curseur — et semblait
 * « coller » au polygone voisin.
 */
export function geoPointAt(x: number, y: number): { lng: number; lat: number } | null {
  const map = getMap?.();
  if (!map) return null;
  try {
    const rect = map.getCanvas().getBoundingClientRect();
    const point = map.unproject([x - rect.left, y - rect.top]);
    if (!Number.isFinite(point.lng) || !Number.isFinite(point.lat)) return null;
    return { lng: point.lng, lat: point.lat };
  } catch {
    return null;
  }
}

/** Position écran d'un point géographique, ou `null`. */
export function screenPointFor(lng: number, lat: number): { x: number; y: number } | null {
  const map = getMap?.();
  if (!map) return null;
  try {
    const point = map.project([lng, lat]);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    return { x: point.x, y: point.y };
  } catch {
    return null;
  }
}
