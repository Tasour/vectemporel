/**
 * Taille de police d'une étiquette, selon la surface de son territoire.
 *
 * Échelle logarithmique : sans elle, un empire dix fois plus grand qu'une
 * principauté produirait une police dix fois plus grosse, illisible aux deux
 * extrémités. Isolé dans ce module pour que le moteur d'étiquettes n'ait pas à
 * importer le store (dépendance circulaire).
 */

export const LABEL_FONT_SIZE_MIN = 8;
export const LABEL_FONT_SIZE_MAX = 28;
/** 1 000 km² en mètres carrés. */
export const LABEL_AREA_MIN = 1e9;
/** 1 000 000 km² en mètres carrés. */
export const LABEL_AREA_MAX = 1e12;

export function calculateFontSize(area: number): number {
  // Clamp area to valid range
  const clampedArea = Math.max(LABEL_AREA_MIN, Math.min(LABEL_AREA_MAX, area));

  // Use logarithmic scaling for better distribution
  const normalized = Math.log10(clampedArea);
  const minLog = Math.log10(LABEL_AREA_MIN);
  const maxLog = Math.log10(LABEL_AREA_MAX);

  // Linear interpolation in log space
  const ratio = (normalized - minLog) / (maxLog - minLog);

  return LABEL_FONT_SIZE_MIN + (LABEL_FONT_SIZE_MAX - LABEL_FONT_SIZE_MIN) * ratio;
}
