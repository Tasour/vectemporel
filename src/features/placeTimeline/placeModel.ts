/**
 * Génération du modèle « git log des civilisations » pour un lieu cliqué.
 *
 * Entrée : un point (lat, lon), la province qui le contient et sa série
 * annuelle issue du pack. Sortie : le payload consommé par `public/lieu/`.
 *
 * Règle du projet : aucune donnée inventée. Chaque couche porte son niveau de
 * provenance (`data`, `derived`, `heuristic`, `absent`) et la page l'affiche.
 */

import type { AtlasProvinceData, AtlasSeriesPoint } from '../atlasPack/atlasPack';
import type { EntityMetadata, Marker } from '../../api/types';

export const PLACE_START = -2000;
export const PLACE_END = 2000;

/**
 * Au-delà, la série n'est plus une histoire : c'est du bruit annuel (certaines
 * provinces Chronas changent de « culture » à chaque année). Une telle couche
 * est écartée et annoncée comme instable plutôt que rendue en 1 400 branches.
 */
export const MAX_LANE_SEGMENTS = 120;

/** Plafond de jalons affichés : au-delà, la colonne devient illisible. */
export const MAX_MILESTONES = 40;

export type LaneId = 'sov' | 'lng' | 'cul' | 'rel' | 'foi';
export type Provenance = 'data' | 'derived' | 'heuristic' | 'absent' | 'unstable';
export type EventLevel = 'major' | 'minor' | 'patch';

export interface PlaceLane {
  id: LaneId;
  name: string;
  short: string;
  color: string;
  desc: string;
  documented: boolean;
  provenance: Provenance;
}

export interface PlaceSegment {
  id: string;
  lane: LaneId;
  sub: number;
  start: number;
  end: number;
  name: string;
  ev?: string;
  p?: string;
  d?: string;
  lv?: EventLevel;
  /** Entité représentée : permet d'ouvrir sa page Wikipédia depuis la frise. */
  ent?: { dim: EntityDimension; id: string; wiki?: string };
  /**
   * La source ne distingue pas la confession de sa famille (ex. « Christianity »
   * au lieu de « Catholicism »). Le segment est conservé mais n'est pas traité
   * comme un changement majeur : cela évite un faux retour en arrière.
   */
  generic?: boolean;
}

export type EntityDimension = 'ruler' | 'culture' | 'religion' | 'religionGeneral';

export interface PlaceMilestone {
  id: string;
  seg: string;
  t: number;
  title: string;
  d?: string;
  lv?: EventLevel;
}

export interface PlaceDependency {
  0: string;
  1: string;
  2: string;
}

export interface PlaceProvenance {
  lane: LaneId;
  level: Provenance;
  source: string;
  note?: string;
}

export interface PlaceGeo {
  lat: number;
  lon: number;
  province: string;
  place: string;
  capital: string;
  year: number;
  population: number;
}

export interface PlacePayload {
  geo: PlaceGeo;
  eras: { n: string; a: number; b: number }[];
  lanes: PlaceLane[];
  segs: PlaceSegment[];
  miles: PlaceMilestone[];
  deps: [string, string, string][];
  provenance: PlaceProvenance[];
  generatedAt: string;
  /** Aire des entités du lieu, par année : « dimension:id » → [[an, km²]]. */
  areas?: Record<string, [number, number][]>;
  /** Population de la province, année par année (0 quand inconnue). */
  population?: [number, number][];
}

export interface PlaceModelInput {
  lat: number;
  lon: number;
  province: string;
  year: number;
  series: AtlasSeriesPoint[];
  metadata: EntityMetadata | null;
  /** Marqueurs déjà filtrés autour du point (rayon appliqué en amont). */
  markers?: NearbyMarker[];
  /** Rayon utilisé pour filtrer les marqueurs, en km (affiché). */
  markerRadiusKm?: number;
}

export interface NearbyMarker {
  marker: Marker;
  distanceKm: number;
}

const ERAS = [
  { n: 'Protohistoire', a: -2000, b: -121 },
  { n: 'Antiquité', a: -121, b: 476 },
  { n: 'Moyen Âge', a: 476, b: 1492 },
  { n: 'Temps modernes', a: 1492, b: 1789 },
  { n: 'Époque contemporaine', a: 1789, b: 2000 },
];

/**
 * Cultures Chronas dont le libellé désigne un groupe ethno-linguistique.
 * Volontairement restreint : hors de cette table, la couche « Langue » reste
 * vide plutôt que devinée. Toute la couche est étiquetée `heuristic`.
 */
const CULTURE_LANGUAGE: Record<string, string> = {
  Arpitan: 'Francoprovençal',
  Occitan: 'Occitan',
  Gallian: 'Gaulois',
  Ligures: 'Ligure',
  Burgundione: 'Burgonde',
  Burgundian: 'Burgonde',
  Frankish: 'Francique',
  Latin: 'Latin',
  Greek: 'Grec',
  Arabian: 'Arabe',
  Berber: 'Berbère',
  Castillian: 'Castillan',
  English: 'Anglais',
  French: 'Français',
  German: 'Allemand',
  Italian: 'Italien',
  Spanish: 'Espagnol',
  Dutch: 'Néerlandais',
  Portuguese: 'Portugais',
  Russian: 'Russe',
  Turkish: 'Turc',
  Persian: 'Persan',
  Hebrew: 'Hébreu',
  Aramaic: 'Araméen',
  Coptic: 'Copte',
  Slavic: 'Slave',
  Norse: 'Vieux norrois',
  Magyar: 'Hongrois',
  Celtic: 'Celtique',
  Basque: 'Basque',
  Hindi: 'Hindi',
  Han: 'Chinois',
  Japanese: 'Japonais',
  Korean: 'Coréen',
  Vietnamese: 'Vietnamien',
};

const LANES: PlaceLane[] = [
  { id: 'sov', name: 'Souverain', short: 'SOUV', color: '#3d9bff', desc: 'Pouvoir & État', documented: true, provenance: 'data' },
  { id: 'lng', name: 'Langue', short: 'LANG', color: '#2ed3b7', desc: 'Parlers & écritures', documented: false, provenance: 'heuristic' },
  { id: 'cul', name: 'Culture', short: 'CULT', color: '#b78cff', desc: 'Arts, savoirs, société', documented: true, provenance: 'data' },
  { id: 'rel', name: 'Religion', short: 'RELI', color: '#ff9f43', desc: 'Systèmes religieux', documented: true, provenance: 'data' },
  { id: 'foi', name: 'Foi', short: 'FOI', color: '#ff5d7a', desc: 'Dogmes & confessions', documented: true, provenance: 'data' },
];

const MARKER_TYPE_LABEL: Record<string, string> = {
  p: 'personne',
  r: 'personnage',
  s: 'savant',
  m: 'militaire',
  c: 'ville',
  battle: 'bataille',
  capital: 'capitale',
};

const MARKER_TYPE_LANE: Record<string, LaneId> = {
  battle: 'sov',
  capital: 'sov',
  c: 'sov',
  p: 'cul',
  r: 'cul',
  s: 'cul',
  m: 'sov',
};

function normalized(value: string): string {
  return value
    .toLowerCase()
    .replace(/^(kingdom|republic|empire|duchy|county|state) of /, '')
    .replace(/^the /, '')
    .trim();
}

function sameEntity(previous: string, next: string): boolean {
  if (!previous || !next) return false;
  const a = normalized(previous);
  const b = normalized(next);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

/**
 * Les libellés d'entités arrivent parfois en minuscules (« lazi », « alan ») :
 * ce sont des noms propres, une majuscule initiale ne change pas le fait.
 */
function tidyLabel(value: string): string {
  if (!value) return value;
  if (value !== value.toLowerCase()) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}


/** Identité Wikipédia d'une entité, quand son identifiant existe. */
function entOf(
  metadata: EntityMetadata | null,
  dim: EntityDimension,
  id: string,
): { dim: EntityDimension; id: string; wiki?: string } | undefined {
  if (!id) return undefined;
  const entry = metadata ? metadata[dim][id] : undefined;
  return entry?.wiki ? { dim, id, wiki: entry.wiki } : { dim, id };
}

/** Enveloppe `ent` prête à étaler dans un point de valeur. */
function entSpread(
  metadata: EntityMetadata | null,
  dim: EntityDimension,
  id: string,
): { ent?: { dim: EntityDimension; id: string; wiki?: string } } {
  const value = entOf(metadata, dim, id);
  return value ? { ent: value } : {};
}

/** Nom lisible d'une entité, avec repli sur l'identifiant brut. */
function entityLabel(metadata: EntityMetadata | null, kind: 'ruler' | 'culture' | 'religion', id: string): string {
  if (!id) return '';
  const name = metadata ? metadata[kind][id]?.name : undefined;
  return name !== undefined && name !== '' ? tidyLabel(name) : tidyLabel(id);
}

/** religionGeneral = parent de l'entité religion. */
function religionGeneralLabel(metadata: EntityMetadata | null, religionId: string): string {
  if (!religionId) return '';
  const parent = metadata ? metadata.religion[religionId]?.parent : undefined;
  if (parent === undefined || parent === '') return '';
  const name = metadata ? metadata.religionGeneral[parent]?.name : undefined;
  return name !== undefined && name !== '' ? tidyLabel(name) : tidyLabel(parent);
}

interface ValuePoint {
  year: number;
  /** `null` = donnée absente pour cette année. */
  value: string | null;
  label: string | null;
  /** Entité source, quand il y en a une (pas pour la couche Langue). */
  ent?: { dim: EntityDimension; id: string; wiki?: string };
  /** Valeur générique : confession non précisée par la source. */
  generic?: boolean;
}

/**
 * Découpe une suite (année, valeur) en segments de valeur constante.
 * Une valeur vide ferme le segment courant : trou = bande « non documenté ».
 */
function buildLaneSegments(
  lane: LaneId,
  points: ValuePoint[],
  makeId: (index: number) => string,
): PlaceSegment[] {
  const segments: PlaceSegment[] = [];
  let current: {
    start: number;
    value: string;
    label: string;
    ent?: { dim: EntityDimension; id: string; wiki?: string };
    generic?: boolean;
  } | null = null;
  let previousId: string | null = null;
  let index = 0;

  const close = (end: number): void => {
    if (!current) return;
    if (end <= current.start) {
      current = null;
      return;
    }
    const id = makeId(index);
    index += 1;
    const isFirst = segments.length === 0;
    const previous = segments[segments.length - 1];
    const level: EventLevel = isFirst
      ? 'major'
      : current.generic
        ? 'patch'
        : lane === 'cul' || lane === 'lng'
          ? 'minor'
          : sameEntity(previous?.name ?? '', current.label)
            ? 'minor'
            : 'major';
    const segment: PlaceSegment = {
      id,
      lane,
      sub: 0,
      start: current.start,
      end,
      name: current.label,
      ev: isFirst ? `État initial — ${current.label}` : `Devient ${current.label}`,
      lv: level,
      ...(current.ent ? { ent: current.ent } : {}),
      ...(current.generic ? { generic: true } : {}),
    };
    // Filiation seulement si les segments se touchent : un trou n'est pas une
    // branche, c'est une absence de donnée.
    if (previousId !== null && previous?.end === current.start) segment.p = previousId;
    segments.push(segment);
    previousId = id;
    current = null;
  };

  for (const point of points) {
    const value = point.value ?? '';
    if (value === '') {
      close(point.year);
      previousId = null;
      continue;
    }
    const label = point.label !== null && point.label !== '' ? point.label : value;
    if (!current) {
      current = {
        start: point.year,
        value,
        label,
        ...(point.ent ? { ent: point.ent } : {}),
        ...(point.generic ? { generic: true } : {}),
      };
      continue;
    }
    if (point.value !== current.value || label !== current.label || (point.generic ?? false) !== (current.generic ?? false)) {
      close(point.year);
      const last = segments[segments.length - 1];
      previousId = last?.end === point.year ? last.id : null;
      current = {
        start: point.year,
        value,
        label,
        ...(point.ent ? { ent: point.ent } : {}),
        ...(point.generic ? { generic: true } : {}),
      };
    }
  }
  close(PLACE_END + 1);
  return segments;
}

function pointsFrom(
  series: AtlasSeriesPoint[],
  pick: (data: AtlasProvinceData) => {
    value: string;
    label: string;
    ent?: { dim: EntityDimension; id: string; wiki?: string };
    generic?: boolean;
  },
): ValuePoint[] {
  const points: ValuePoint[] = [];
  for (const point of series) {
    if (!point.data) {
      points.push({ year: point.year, value: '', label: '' });
      continue;
    }
    const picked = pick(point.data);
    points.push({
      year: point.year,
      value: picked.value,
      label: picked.label,
      ...(picked.ent ? { ent: picked.ent } : {}),
      ...(picked.generic ? { generic: true } : {}),
    });
  }
  return points;
}

/**
 * Chemin critique heuristique : corrélation temporelle entre changements
 * majeurs de couches différentes. Ce n'est **pas** une causalité documentée.
 */
function buildHeuristicDeps(segments: PlaceSegment[], seenIds: Set<string>): [string, string, string][] {
  const majors = segments
    .filter((segment) => segment.lv === 'major' && seenIds.has(segment.id))
    .slice()
    .sort((a, b) => a.start - b.start);

  const candidates: { a: PlaceSegment; b: PlaceSegment; gap: number }[] = [];
  for (const b of majors) {
    let best: PlaceSegment | null = null;
    for (const a of majors) {
      if (a.id === b.id || a.lane === b.lane) continue;
      const gap = b.start - a.start;
      if (gap <= 0 || gap > 60) continue;
      if (!best || gap < b.start - best.start) best = a;
    }
    if (best) candidates.push({ a: best, b, gap: b.start - best.start });
  }

  return candidates
    .sort((x, y) => x.gap - y.gap)
    .slice(0, 15)
    .map(({ a, b }) => [a.id, b.id, 'corrélation temporelle (heuristique)'] as [string, string, string]);
}

function segmentAt(segments: PlaceSegment[], lane: LaneId, year: number): PlaceSegment | null {
  for (const segment of segments) {
    if (segment.lane !== lane) continue;
    if (segment.start <= year && year < segment.end) return segment;
  }
  return null;
}

/** Construit le payload complet consommé par la page « frise du lieu ». */
export function buildPlacePayload(input: PlaceModelInput): PlacePayload {
  const { series, metadata } = input;
  const segments: PlaceSegment[] = [];

  const sov = buildLaneSegments('sov', pointsFrom(series, (data) => ({
    value: data[0],
    label: entityLabel(metadata, 'ruler', data[0]),
    ...entSpread(metadata, 'ruler', data[0]),
  })), (index) => `sov-${String(index)}`);

  const cul = buildLaneSegments('cul', pointsFrom(series, (data) => ({
    value: data[1],
    label: entityLabel(metadata, 'culture', data[1]),
    ...entSpread(metadata, 'culture', data[1]),
  })), (index) => `cul-${String(index)}`);

  const rel = buildLaneSegments('rel', pointsFrom(series, (data) => {
    const parentId = metadata?.religion[data[2]]?.parent ?? '';
    const label = religionGeneralLabel(metadata, data[2]);
    return {
      value: label,
      label,
      ...entSpread(metadata, 'religionGeneral', parentId),
    };
  }), (index) => `rel-${String(index)}`);

  const foi = buildLaneSegments('foi', pointsFrom(series, (data) => {
    const religionId = data[2];
    const familyId = metadata ? metadata.religion[religionId]?.parent : undefined;
    const familyName = familyId && metadata ? metadata.religionGeneral[familyId]?.name : undefined;
    const label = entityLabel(metadata, 'religion', religionId);
    // La source emploie parfois la famille à la place de la confession
    // (« Christianity » au lieu de « Catholicism ») : on le signale au lieu de
    // fabriquer un retour en arrière.
    const generic = religionId === familyId
      || label.toLowerCase() === (familyName ?? '').toLowerCase();
    return {
      value: religionId,
      label,
      ...entSpread(metadata, 'religion', religionId),
      ...(generic ? { generic: true } : {}),
    };
  }), (index) => `foi-${String(index)}`);

  const lng = buildLaneSegments('lng', pointsFrom(series, (data) => {
    const culture = data[1];
    const name = entityLabel(metadata, 'culture', culture);
    const language = CULTURE_LANGUAGE[name] ?? CULTURE_LANGUAGE[culture] ?? '';
    return { value: language, label: language };
  }), (index) => `lng-${String(index)}`);

  const rawLanes: { id: LaneId; list: PlaceSegment[] }[] = [
    { id: 'sov', list: sov },
    { id: 'lng', list: lng },
    { id: 'cul', list: cul },
    { id: 'rel', list: rel },
    { id: 'foi', list: foi },
  ];
  const unstable = new Set<LaneId>();
  for (const { id, list } of rawLanes) {
    if (list.length > MAX_LANE_SEGMENTS) {
      unstable.add(id);
      continue;
    }
    segments.push(...list);
  }

  const miles: PlaceMilestone[] = [];
  const seenMarkers = new Set<string>();
  for (const { marker, distanceKm } of input.markers ?? []) {
    if (marker.name === '' || seenMarkers.has(marker._id)) continue;
    const year = Math.round(marker.year);
    if (!Number.isFinite(year) || year < PLACE_START || year > PLACE_END) continue;
    const lane = MARKER_TYPE_LANE[marker.type] ?? 'cul';
    const segment = segmentAt(segments, lane, year);
    if (!segment) continue;
    seenMarkers.add(marker._id);
    const label = MARKER_TYPE_LABEL[marker.type] ?? marker.type;
    miles.push({
      id: `m-${marker._id}`,
      seg: segment.id,
      t: year,
      title: marker.name,
      d: `${label} · ${distanceKm.toFixed(0)} km du point cliqué`,
      lv: 'patch',
    });
  }
  miles.sort((a, b) => a.t - b.t);
  if (miles.length > MAX_MILESTONES) miles.length = MAX_MILESTONES;

  const yearIndex = series.findIndex((point) => point.year === input.year);
  const current = yearIndex >= 0 ? series[yearIndex]?.data ?? null : null;
  const capital = current?.[3] ?? '';
  const population = current?.[4] ?? 0;

  const lanes = LANES.map((lane) => {
    const hasSegments = segments.some((segment) => segment.lane === lane.id);
    const level: Provenance = unstable.has(lane.id)
      ? 'unstable'
      : lane.id === 'lng'
        ? (hasSegments ? 'heuristic' : 'absent')
        : (hasSegments ? lane.provenance : 'absent');
    return { ...lane, documented: level === 'data' || level === 'derived', provenance: level };
  });

  const seenIds = new Set(segments.map((segment) => segment.id));
  const deps = buildHeuristicDeps(segments, seenIds);

  const countOf = (id: LaneId): number => rawLanes.find((entry) => entry.id === id)?.list.length ?? 0;
  const unstableNote = (id: LaneId): string | undefined => (unstable.has(id)
    ? `${String(countOf(id))} changements sur 4 000 ans : série trop instable pour un graphe de branches.`
    : undefined);
  const noteOf = (note?: string): { note?: string } => (note ? { note } : {});
  const provenance: PlaceProvenance[] = [
    {
      lane: 'sov',
      level: lanes[0]?.provenance ?? 'absent',
      source: 'Chronas — entité politique de la province',
      ...noteOf(unstableNote('sov')),
    },
    {
      lane: 'lng',
      level: lanes[1]?.provenance ?? 'absent',
      source: 'Lecture de la culture comme groupe ethno-linguistique',
      ...noteOf(unstableNote('lng') ?? 'Non sourcé : la langue n\'existe pas comme champ dans les données.'),
    },
    {
      lane: 'cul',
      level: lanes[2]?.provenance ?? 'absent',
      source: 'Chronas — entité culturelle de la province',
      ...noteOf(unstableNote('cul')),
    },
    {
      lane: 'rel',
      level: lanes[3]?.provenance ?? 'absent',
      source: 'Chronas — famille religieuse (parent de la religion)',
      ...noteOf(unstableNote('rel')),
    },
    {
      lane: 'foi',
      level: lanes[4]?.provenance ?? 'absent',
      source: 'Chronas — confession religieuse de la province',
      ...noteOf(unstableNote('foi')),
    },
  ];

  return {
    population: series
      .map((point) => [point.year, point.data?.[4] ?? 0] as [number, number])
      .filter(([, value]) => value > 0),
    geo: {
      lat: input.lat,
      lon: input.lon,
      province: input.province,
      place: input.province,
      capital,
      year: input.year,
      population,
    },
    eras: ERAS,
    lanes,
    segs: segments,
    miles,
    deps,
    provenance,
    generatedAt: new Date().toISOString(),
  };
}

/** Libellé de rayon utilisé dans les notes de la page. */
export const PLACE_MARKER_RADIUS_KM = 25;

export function markerDistanceKm(lat: number, lon: number, marker: Marker): number {
  const coo = marker.coo;
  if (!Array.isArray(coo)) return Number.POSITIVE_INFINITY;
  const dLon = (coo[0] - lon) * Math.cos((lat * Math.PI) / 180) * 111.32;
  const dLat = (coo[1] - lat) * 110.57;
  return Math.hypot(dLon, dLat);
}
