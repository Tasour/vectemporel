/**
 * Construit la « frise du lieu » pour un point cliqué.
 *
 * Deux sorties :
 *   - `buildPlacePayloadFor()` : le payload, remis au lecteur intégré ;
 *   - `openPlaceTimeline()`    : la même page ouverte dans un onglet, avec son
 *     payload déposé dans `localStorage` et un identifiant `#p=<id>`.
 *
 * L'app possède déjà tout hors ligne (pack atlas + pack marqueurs +
 * métadonnées) : aucune requête réseau n'est nécessaire pour ce payload.
 */

import { ensureAtlasPack } from '../atlasPack/atlasPack';
import { ensureMarkersPack, getReadyMarkersPack } from '../atlasPack/markersPack';
import { ensureEntityAreas, pickAreaSeries } from './entityAreas';
import { useMapStore } from '../../stores/mapStore';
import { useTimelineStore } from '../../stores/timelineStore';
import {
  buildPlacePayload,
  markerDistanceKm,
  PLACE_END,
  PLACE_MARKER_RADIUS_KM,
  PLACE_START,
  type NearbyMarker,
  type PlacePayload,
} from './placeModel';
import { getPlaceClick } from './placeContext';
import { METADATA } from '../../api/endpoints';

const STORAGE_PREFIX = 'vectemporel.place.';
const MAX_STORED_PAYLOADS = 3;
/** Un lieu n'a pas 5 000 jalons : on garde les plus proches. */
const MAX_NEARBY_MARKERS = 40;

function collectNearbyMarkers(lat: number, lon: number): NearbyMarker[] {
  const pack = getReadyMarkersPack();
  if (!pack) return [];
  const found = new Map<string, NearbyMarker>();
  for (let year = PLACE_START; year <= PLACE_END; year += 1) {
    const markers = pack.getYear(year);
    for (const marker of markers) {
      if (marker._id === '' || found.has(marker._id)) continue;
      const distanceKm = markerDistanceKm(lat, lon, marker);
      // Coordonnées absentes → NaN : la comparaison serait fausse et le
      // marqueur passerait le filtre. On l'écarte explicitement.
      if (!Number.isFinite(distanceKm) || distanceKm > PLACE_MARKER_RADIUS_KM) continue;
      found.set(marker._id, { marker, distanceKm });
    }
  }
  return Array.from(found.values())
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, MAX_NEARBY_MARKERS);
}

/** Ne garde que les derniers payloads : le stockage reste borné. */
function pruneStoredPayloads(keepId: string): void {
  try {
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(STORAGE_PREFIX) && key !== `${STORAGE_PREFIX}${keepId}`) keys.push(key);
    }
    keys.slice(0, Math.max(0, keys.length - MAX_STORED_PAYLOADS + 1)).forEach((key) => {
      localStorage.removeItem(key);
    });
  } catch {
    // Stockage indisponible : la page affichera son message d'absence de données.
  }
}

function storePayload(payload: PlacePayload, id: string): boolean {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${id}`, JSON.stringify(payload));
    pruneStoredPayloads(id);
    return true;
  } catch {
    return false;
  }
}

/**
 * Centre de la boîte englobante d'une province.
 *
 * Les liens profonds arrivent sans clic : sans coordonnées, la frise
 * afficherait le centre du viewport, qui n'a aucun rapport avec le lieu. On
 * lit donc la géométrie des provinces (servie par le miroir, donc hors ligne)
 * et on mémorise le résultat.
 */
const centroidCache = new Map<string, [number, number] | null>();

interface ProvincesGeoJson {
  provinces?: { features?: { properties?: { name?: string } | null; geometry?: { coordinates?: unknown } }[] };
}

function bboxCenter(coordinates: unknown): [number, number] | null {
  const points: number[][] = [];
  const walk = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    const [first, second] = node as [unknown, unknown];
    if (typeof first === 'number' && typeof second === 'number') {
      points.push(node as number[]);
      return;
    }
    for (const child of node) walk(child);
  };
  walk(coordinates);
  let minLon = Infinity; let maxLon = -Infinity; let minLat = Infinity; let maxLat = -Infinity;
  for (const position of points) {
    const lon = position[0];
    const lat = position[1];
    if (lon === undefined || lat === undefined) continue;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  if (!Number.isFinite(minLon) || !Number.isFinite(minLat)) return null;
  return [(minLon + maxLon) / 2, (minLat + maxLat) / 2];
}

export async function fetchProvinceCentroid(province: string): Promise<[number, number] | null> {
  if (centroidCache.has(province)) return centroidCache.get(province) ?? null;
  try {
    // Exactement la même requête que l'app : c'est la seule variante que le
    // miroir hors ligne contient.
    const url = new URL(`api/v1${METADATA.GET_INIT}`, document.baseURI).toString();
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    const payload = (await response.json()) as ProvincesGeoJson;
    const feature = payload.provinces?.features?.find((item) => item.properties?.name === province);
    const center = feature ? bboxCenter(feature.geometry?.coordinates) : null;
    centroidCache.set(province, center);
    return center;
  } catch {
    centroidCache.set(province, null);
    return null;
  }
}

export interface OpenPlaceTimelineOptions {
  lat?: number;
  lon?: number;
  province?: string;
  year?: number;
}

/**
 * Construit le payload sans rien ouvrir. Retourne `null` quand la province est
 * inconnue.
 */
export async function buildPlacePayloadFor(
  options: OpenPlaceTimelineOptions = {},
): Promise<PlacePayload | null> {
  const click = getPlaceClick();
  const mapState = useMapStore.getState();
  const viewport = mapState.viewport;

  const province = options.province ?? click?.province ?? mapState.selectedProvince ?? '';
  if (!province) return null;

  let lat = options.lat ?? click?.lat ?? viewport.latitude;
  let lon = options.lon ?? click?.lon ?? viewport.longitude;
  const year = options.year ?? click?.year ?? useTimelineStore.getState().selectedYear;

  const pack = await ensureAtlasPack();
  let series = pack?.seriesForProvince(province) ?? [];
  series = series.filter((point) => point.year >= PLACE_START && point.year <= PLACE_END);

  // Repli sans pack : on n'a que l'année courante, la page restera très pauvre
  // mais ne casse pas.
  if (series.length === 0) {
    const data = mapState.currentAreaData?.[province];
    if (data) series = [{ year, data }];
  }

  // Sans clic (lien profond, tiroir), le centre de la province remplace le
  // centre du viewport — calculé ici, une fois la géométrie chargée.
  if (options.lat === undefined && click?.lat === undefined) {
    const centroid = await fetchProvinceCentroid(province);
    if (centroid) {
      lon = centroid[0];
      lat = centroid[1];
    }
  }

  if (!getReadyMarkersPack()) await ensureMarkersPack();
  const markers = collectNearbyMarkers(lat, lon);

  // Les métadonnées arrivent en asynchrone : si le clic tombe pendant un
  // rechargement, les entités s'afficheraient sous leur identifiant brut.
  let metadata = mapState.metadata;
  if (!metadata || Object.keys(metadata.ruler).length === 0) {
    metadata = (await useMapStore.getState().loadMetadata()) ?? mapState.metadata;
  }

  const payload = buildPlacePayload({
    lat,
    lon,
    province,
    year,
    series,
    metadata,
    markers,
    markerRadiusKm: PLACE_MARKER_RADIUS_KM,
  });

  // Aires de territoire : séries des entités présentes dans les branches,
  // chargées à la demande et bornées à celles du lieu.
  const areas = await ensureEntityAreas();
  if (areas) {
    const keys = new Set<string>();
    for (const segment of payload.segs) {
      const ent = segment.ent;
      if (ent?.dim && ent.id) keys.add(`${ent.dim}:${ent.id}`);
    }
    payload.areas = pickAreaSeries([...keys]);
  }
  return payload;
}

/**
 * Construit et ouvre la page du lieu dans un onglet. Retourne false si la
 * province est inconnue ou si le stockage refuse le payload.
 */
export async function openPlaceTimeline(options: OpenPlaceTimelineOptions = {}): Promise<boolean> {
  const payload = await buildPlacePayloadFor(options);
  if (!payload) return false;

  const id = `${Date.now().toString(36)}${String(Math.round(payload.geo.lat * 1000))}${String(Math.round(payload.geo.lon * 1000))}`;
  if (!storePayload(payload, id)) return false;

  const url = new URL(`lieu/index.html#p=${id}`, document.baseURI).toString();
  window.open(url, '_blank', 'noopener');
  return true;
}
