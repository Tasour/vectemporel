/**
 * Identifiant lisible et stable d'un nom de province, utilisé par les liens
 * profonds (`?place=dauphine`). Volontairement simple : accents retirés,
 * minuscules, tirets — l'inverse exact n'est pas nécessaire puisque le nom
 * réel est retrouvé dans la liste des provinces.
 */
export function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
