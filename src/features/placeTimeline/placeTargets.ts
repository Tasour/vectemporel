/**
 * Source unique de la légende d'un point et de ce qu'on peut en ouvrir.
 *
 * La carte de survol et le sélecteur tactile s'appuient tous deux sur ce
 * module : mêmes lignes, mêmes couleurs, mêmes disponibilités. Un élément sans
 * cible n'apparaît pas — on n'affiche jamais une action qui ne mène nulle part.
 */

import type { EntityMetadata } from '../../api/types';
import type { AreaColorDimension } from '../../stores/mapStore';
import { hasProvinceArticle } from './researchPack';
import type { ProvinceFeatureProperties } from '../../components/map/ProvinceTooltip/ProvinceTooltip.utils';

export interface LegendRow {
  dimension: AreaColorDimension;
  /** Libellé de la dimension : Souverain, Culture, Religion, Foi. */
  label: string;
  /** Nom de l'entité à cet endroit et à cette année. */
  name: string;
  color?: string;
  /** Identifiant de l'entité, pour ouvrir son article. */
  entityId?: string;
}

const DIMENSION_LABEL: Record<string, string> = {
  ruler: 'Souverain',
  culture: 'Culture',
  religion: 'Religion',
  religionGeneral: 'Foi',
  population: 'Population',
};

export function dimensionLabel(dimension: AreaColorDimension): string {
  return DIMENSION_LABEL[dimension] ?? dimension;
}

function entryFor(
  metadata: EntityMetadata | null,
  dimension: AreaColorDimension,
  id: string,
): { name?: string; color?: string } | undefined {
  if (!metadata) return undefined;
  if (dimension === 'religionGeneral') return metadata.religionGeneral[id];
  if (dimension === 'population') return undefined;
  return metadata[dimension][id];
}

/**
 * Les quatre lignes de la légende, dans l'ordre de lecture habituel.
 * Une ligne sans entité connue est omise.
 */
export function buildLegendRows(
  feature: ProvinceFeatureProperties | null,
  metadata: EntityMetadata | null,
): LegendRow[] {
  if (!feature) return [];
  const specs: { dimension: AreaColorDimension; id?: string | undefined }[] = [
    { dimension: 'ruler', id: feature.r },
    { dimension: 'culture', id: feature.c },
    { dimension: 'religion', id: feature.e },
    { dimension: 'religionGeneral', id: feature.g },
  ];

  const rows: LegendRow[] = [];
  for (const spec of specs) {
    if (!spec.id) continue;
    const entry = entryFor(metadata, spec.dimension, spec.id) ?? { name: spec.id };
    rows.push({
      dimension: spec.dimension,
      label: dimensionLabel(spec.dimension),
      name: entry.name ?? spec.id,
      ...(entry.color ? { color: entry.color } : {}),
      entityId: spec.id,
    });
  }
  return rows;
}

export interface PlaceActions {
  article: boolean;
  timeline: boolean;
}

/** Ce qu'on peut ouvrir pour cette province, sans réseau. */
export function actionsForProvince(
  province: string,
  options: { hasTimeline?: boolean } = {},
): PlaceActions {
  return {
    article: hasProvinceArticle(province),
    timeline: options.hasTimeline ?? true,
  };
}
