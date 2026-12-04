/**
 * Moteur d'étiquettes de la carte.
 *
 * Le calcul complet coûte 36 à 62 ms : c'est trop pour une image, et c'est ce
 * qui obligeait à geler les étiquettes pendant un geste (elles montraient donc
 * l'année précédente). Or le décor ne bouge presque pas d'un an au suivant :
 * mesuré sur dix années, seuls 1 à 8 % des entités voient leur territoire
 * changer.
 *
 * Ce module exploite cette propriété : sur chaque année, il compare la carte
 * « province → entité » avec la précédente et ne reconstruit que les entités
 * touchées — soit une poignée, donc ~1 ms au lieu de 36.
 *
 * Le résultat est identique à un calcul complet : le test de parité le vérifie.
 */

import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import { area as turfArea, bezierSpline, centroid as turfCentroid, length as turfLength, lineString } from '@turf/turf';
import { AREA_LABEL_CONFIG } from '../../config/mapTheme';
import { findConnectedComponents } from '../../utils/geoLabelUtils';
import { calculateFontSize } from './labelFont';
import type {
  LabelFeatureProperties,
  LabelLineFeatureProperties,
} from '../../stores/mapStore';

/** Index de chaque dimension dans les données d'aires. */
export type LabelDimension = 'ruler' | 'culture' | 'religion' | 'religionGeneral';

/** Au-delà, on ne garde que les plus grandes entités : au-delà c'est illisible. */
const MAX_POINT_LABELS = 90;

interface ProvinceGeometry {
  centroid: [number, number];
  area: number;
  rings: number[][][];
}

interface ProvinceInfo extends ProvinceGeometry {
  featureIndex: number;
  provinceId: string;
}

interface EntityLabels {
  /** Provinces composant l'entité, pour reconstruire si elle change. */
  provinces: Set<string>;
  point: Feature<Point, LabelFeatureProperties>[];
  line: Feature<LineString, LabelLineFeatureProperties>[];
  area: number;
}

export interface LabelOutput {
  labelData: FeatureCollection<Point, LabelFeatureProperties>;
  labelLineData: FeatureCollection<LineString, LabelLineFeatureProperties>;
  /** Nombre d'entités reconstruites — 0 quand rien n'a bougé. */
  rebuilt: number;
  /** Vrai quand il reste des entités à reconstruire : rappeler `update`. */
  pending?: boolean;
}

export interface LabelInput {
  areaData: Record<string, readonly unknown[]>;
  dimensionIndex: number;
  dimension: LabelDimension;
  metadataNames: Record<string, { name?: string } | undefined>;
  /** Résolution religion → religion générale, quand la dimension le demande. */
  resolveParent?: (value: string) => string;
  provinces: Feature[];
  adjacency: Map<number, Set<number>> | null;
}

/** Étiquettes de remplissage du jeu de données, jamais affichées. */
const JUNK_LABEL = /^(na|n\.?a\.?|xxx|bar|-+|\?+)$/i;

interface EngineState {
  dimension: LabelDimension | null;
  metadataNames: Record<string, { name?: string } | undefined> | null;
  firstFeature: Feature | null;
  adjacency: Map<number, Set<number>> | null;
  /** province → entité de l'année courante. */
  provinceEntity: Map<string, string>;
  /** entité → géométries déjà calculées pour ses provinces. */
  byEntity: Map<string, EntityLabels>;
  /** géométrie par province, calculée une seule fois. */
  geometry: WeakMap<Feature, ProvinceGeometry>;
  /** province → sa feature, pour retrouver la géométrie. */
  provinceFeature: Map<string, Feature>;
  /** province → son rang dans la collection (graphe d'adjacence). */
  provinceIndex: Map<string, number>;
}

function createState(): EngineState {
  return {
    dimension: null,
    metadataNames: null,
    firstFeature: null,
    adjacency: null,
    provinceEntity: new Map(),
    byEntity: new Map(),
    geometry: new WeakMap(),
    provinceFeature: new Map(),
    provinceIndex: new Map(),
  };
}

function geometryOf(state: EngineState, feature: Feature): ProvinceGeometry | null {
  let geometry = state.geometry.get(feature);
  if (geometry) return geometry;
  try {
    const centroid = turfCentroid(feature);
    const geom = feature.geometry;
    const rings: number[][][] = [];
    if (geom.type === 'Polygon') {
      rings.push(...(geom.coordinates as number[][][]));
    } else if (geom.type === 'MultiPolygon') {
      for (const polygon of geom.coordinates) rings.push(...(polygon as number[][][]));
    }
    geometry = {
      centroid: centroid.geometry.coordinates as [number, number],
      area: turfArea(feature),
      rings,
    };
    state.geometry.set(feature, geometry);
    return geometry;
  } catch {
    return null;
  }
}

/** Construit les étiquettes d'une entité à partir de ses provinces. */
function buildEntity(
  entityId: string,
  provinceIds: Set<string>,
  state: EngineState,
  names: Record<string, { name?: string } | undefined>,
  adjacency: Map<number, Set<number>> | null,
  dimension: LabelDimension,
): EntityLabels {
  const empty: EntityLabels = { provinces: provinceIds, point: [], line: [], area: 0 };
  const entityName = names[entityId]?.name ?? '';
  // Un identifiant brut (« CLY ») ou un libellé de remplissage ne s'affiche pas.
  if (!entityName.trim() || JUNK_LABEL.test(entityName.trim())) return empty;

  const infos: ProvinceInfo[] = [];
  for (const provinceId of provinceIds) {
    const feature = state.provinceFeature.get(provinceId);
    if (!feature) continue;
    const geometry = geometryOf(state, feature);
    if (!geometry) continue;
    infos.push({
      ...geometry,
      featureIndex: state.provinceIndex.get(provinceId) ?? 0,
      provinceId,
    });
  }
  if (infos.length === 0) return empty;

  let clusters: ProvinceInfo[][];
  if (adjacency) {
    const components = findConnectedComponents(infos.map((info) => info.featureIndex), adjacency);
    const byIndex = new Map(infos.map((info) => [info.featureIndex, info]));
    clusters = components.map((component) => component
      .map((index) => byIndex.get(index))
      .filter((info): info is ProvinceInfo => info !== undefined));
  } else {
    clusters = [infos];
  }

  const totalArea = infos.reduce((sum, info) => sum + info.area, 0);
  // Les miettes d'un territoire ne méritent pas un nom : 5 % de sa surface.
  clusters = clusters.filter((cluster) => (
    cluster.reduce((sum, info) => sum + info.area, 0) >= totalArea * 0.05
  ));

  const point: Feature<Point, LabelFeatureProperties>[] = [];
  const line: Feature<LineString, LabelLineFeatureProperties>[] = [];

  for (const cluster of clusters) {
    let clusterArea = 0;
    let weightedLng = 0;
    let weightedLat = 0;
    for (const info of cluster) {
      clusterArea += info.area;
      weightedLng += info.centroid[0] * info.area;
      weightedLat += info.centroid[1] * info.area;
    }
    if (clusterArea === 0) continue;

    const lng = weightedLng / clusterArea;
    const lat = weightedLat / clusterArea;
    point.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: {
        name: entityName,
        fontSize: calculateFontSize(clusterArea),
        entityId,
        dimension,
      },
    });

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let minXPt: [number, number] = [0, 0];
    let maxXPt: [number, number] = [0, 0];
    let minYPt: [number, number] = [0, 0];
    let maxYPt: [number, number] = [0, 0];

    for (const info of cluster) {
      for (const ring of info.rings) {
        for (const coordinate of ring) {
          const cx = coordinate[0] ?? 0;
          const cy = coordinate[1] ?? 0;
          if (cx < minX) { minX = cx; minXPt = [cx, cy]; }
          if (cx > maxX) { maxX = cx; maxXPt = [cx, cy]; }
          if (cy < minY) { minY = cy; minYPt = [cx, cy]; }
          if (cy > maxY) { maxY = cy; maxYPt = [cx, cy]; }
        }
      }
    }

    const xSpan = maxX - minX;
    const ySpan = maxY - minY;
    let lineCoords: [number, number][];
    if (xSpan > ySpan) {
      lineCoords = [minXPt, [lng, lat], maxXPt];
    } else if (minYPt[0] - maxYPt[0] < 1) {
      lineCoords = [minYPt, [lng, lat], maxYPt];
    } else {
      lineCoords = [maxYPt, [lng, lat], minYPt];
    }

    try {
      const bareLine = lineString(lineCoords);
      const bezier = bezierSpline(bareLine, AREA_LABEL_CONFIG.bezierOptions);
      const distance = turfLength(bareLine, { units: 'kilometers' });
      line.push({
        type: 'Feature',
        geometry: bezier.geometry,
        properties: {
          n: entityName,
          d: distance / Math.pow(entityName.length, 0.2),
          entityId,
        },
      });
    } catch {
      // Sans courbe, le point reste : l'étiquette s'affiche quand même.
    }
  }

  return { provinces: provinceIds, point, line, area: totalArea };
}

interface PendingWork {
  dimension: LabelDimension;
  metadataNames: Record<string, { name?: string } | undefined>;
  adjacency: LabelInput['adjacency'];
  remaining: string[];
  rebuilt: number;
}

export class LabelEngine {
  private state: EngineState = createState();
  /** Travail interrompu par le budget : repris au prochain appel. */
  private pendingWork: PendingWork | null = null;
  private last: { labelData: LabelOutput['labelData']; labelLineData: LabelOutput['labelLineData'] } = {
    labelData: { type: 'FeatureCollection', features: [] },
    labelLineData: { type: 'FeatureCollection', features: [] },
  };

  /** Étiquettes à jour pour l'état fourni ; ne recalcule que ce qui a bougé. */
  update(input: LabelInput, budgetMs = Number.POSITIVE_INFINITY): LabelOutput {
    const { dimension, metadataNames, provinces, adjacency } = input;
    const started = typeof performance === 'undefined' ? 0 : performance.now();

    // Reprise d'un calcul interrompu : les entités restantes sont traitées
    // avant tout autre travail.
    if (this.pendingWork?.dimension === dimension
      && this.pendingWork.metadataNames === metadataNames) {
      const work = this.pendingWork;
      while (work.remaining.length > 0) {
        const entityId = work.remaining.pop();
        if (!entityId) continue;
        const labels = this.state.byEntity.get(entityId);
        if (!labels || labels.provinces.size === 0) {
          this.state.byEntity.delete(entityId);
        } else {
          this.state.byEntity.set(entityId, buildEntity(
            entityId, labels.provinces, this.state, metadataNames, adjacency, dimension,
          ));
        }
        work.rebuilt += 1;
        if (typeof performance !== 'undefined' && performance.now() - started > budgetMs) {
          return { ...this.last, rebuilt: 0, pending: true };
        }
      }
      this.pendingWork = null;
      const assembled = this.assemble(this.state.byEntity, work.rebuilt);
      this.last = { labelData: assembled.labelData, labelLineData: assembled.labelLineData };
      return assembled;
    }
    const firstFeature = provinces[0] ?? null;
    const baseChanged = this.state.dimension !== dimension
      || this.state.metadataNames !== metadataNames
      || this.state.firstFeature !== firstFeature
      || this.state.adjacency !== adjacency;

    if (baseChanged) {
      this.state = createState();
      this.state.dimension = dimension;
      this.state.metadataNames = metadataNames;
      this.state.firstFeature = firstFeature;
      this.state.adjacency = adjacency;
      provinces.forEach((feature, index) => {
        const provinceId = (feature.properties?.['id'] as string | undefined)
          ?? (feature.properties?.['name'] as string | undefined);
        if (!provinceId) return;
        this.state.provinceFeature.set(provinceId, feature);
        this.state.provinceIndex.set(provinceId, index);
      });
    }

    const dirty = new Set<string>();
    const { provinceEntity, byEntity } = this.state;
    const { areaData, dimensionIndex, resolveParent } = input;

    // Un seul passage sur les provinces : seules les entités dont l'appartenance
    // change sont marquées.
    for (const provinceId of this.state.provinceFeature.keys()) {
      const row = areaData[provinceId];
      let entity = row ? (row[dimensionIndex] as string | undefined) ?? '' : '';
      if (entity && dimension === 'religionGeneral' && resolveParent) {
        entity = resolveParent(entity) || entity;
      }
      const previous = provinceEntity.get(provinceId) ?? '';
      if (entity === previous) continue;

      if (previous) {
        const labels = byEntity.get(previous);
        labels?.provinces.delete(provinceId);
        dirty.add(previous);
      }
      if (entity) {
        let labels = byEntity.get(entity);
        if (!labels) {
          labels = { provinces: new Set(), point: [], line: [], area: 0 };
          byEntity.set(entity, labels);
        }
        labels.provinces.add(provinceId);
        provinceEntity.set(provinceId, entity);
        dirty.add(entity);
      } else {
        provinceEntity.delete(provinceId);
      }
    }

    const remaining = [...dirty];
    let rebuilt = 0;
    while (remaining.length > 0) {
      const entityId = remaining.pop();
      if (!entityId) continue;
      const labels = byEntity.get(entityId);
      if (!labels || labels.provinces.size === 0) {
        byEntity.delete(entityId);
      } else {
        byEntity.set(entityId, buildEntity(
          entityId,
          labels.provinces,
          this.state,
          metadataNames,
          adjacency,
          dimension,
        ));
      }
      rebuilt += 1;
      // Budget dépassé : on rend la main, la suite viendra à l'image suivante.
      if (typeof performance !== 'undefined' && performance.now() - started > budgetMs
        && remaining.length > 0) {
        this.pendingWork = {
          dimension,
          metadataNames,
          adjacency,
          remaining,
          rebuilt,
        };
        return { ...this.last, rebuilt, pending: true };
      }
    }

    if (this.pendingWork) this.pendingWork = null;
    const assembled = this.assemble(byEntity, rebuilt);
    this.last = { labelData: assembled.labelData, labelLineData: assembled.labelLineData };
    return assembled;
  }

  /**
   * Assemble la collection finale. Déduplication par nom et plafond : sur
   * certaines années, les points se comptaient par centaines et se
   * chevauchaient — illisible. On garde les plus grandes entités.
   */
  private assemble(byEntity: Map<string, EntityLabels>, rebuilt: number): LabelOutput {
    const features: Feature<Point, LabelFeatureProperties>[] = [];
    const lines: Feature<LineString, LabelLineFeatureProperties>[] = [];

    const ranked = [...byEntity.entries()]
      .filter(([, labels]) => labels.point.length > 0)
      .sort((a, b) => b[1].area - a[1].area);

    const seen = new Set<string>();
    let kept = 0;
    for (const [, labels] of ranked) {
      const name = labels.point[0]?.properties.name ?? '';
      const key = name.toLowerCase();
      if (key && seen.has(key)) continue;
      if (kept >= MAX_POINT_LABELS) break;
      seen.add(key);
      features.push(...labels.point);
      lines.push(...labels.line);
      kept += 1;
    }

    return {
      labelData: { type: 'FeatureCollection', features },
      labelLineData: { type: 'FeatureCollection', features: lines },
      rebuilt,
    };
  }
}
