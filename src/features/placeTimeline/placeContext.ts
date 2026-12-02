/**
 * Dernier clic sur la carte : coordonnées exactes et province.
 *
 * Volontairement hors React : le tiroir de province est déjà ouvert quand on
 * clique, il n'a pas besoin d'un rendu supplémentaire pour connaître le point.
 */

export interface PlaceClick {
  lat: number;
  lon: number;
  province: string;
  year: number;
}

let lastClick: PlaceClick | null = null;

export function rememberPlaceClick(click: PlaceClick): void {
  lastClick = click;
}

export function getPlaceClick(): PlaceClick | null {
  return lastClick;
}

export function clearPlaceClick(): void {
  lastClick = null;
}
