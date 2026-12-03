/**
 * Ouverture des cibles du sélecteur de carte.
 *
 * La résolution Wikipédia est asynchrone mais ne bloque jamais l'ouverture :
 * la fenêtre s'affiche immédiatement, l'onglet « Wikipédia » se remplit dès que
 * le titre exact est connu.
 */

import { usePlaceReaderStore, type ReaderTarget } from './placeReaderStore';
import { resolveEntityTarget, resolveProvinceTitle } from './wikiTarget';
import type { AreaColorDimension } from '../../stores/mapStore';

export interface OpenEntityOptions {
  dimension: Exclude<AreaColorDimension, 'population'>;
  name: string;
  /** Identifiant de métadonnées, clé du corpus. */
  id?: string;
  /** Province d'où l'on vient : ouvre aussi l'onglet Frise. */
  province?: string;
  enwikiSlug?: string;
}

/** Ouvre la frise de la province, puis complète le lien Wikipédia. */
export async function openProvinceReader(name: string, tab?: 'frise' | 'wiki'): Promise<void> {
  const store = usePlaceReaderStore.getState();
  store.open({ kind: 'province', name, wiki: null }, tab);
  try {
    const wiki = await resolveProvinceTitle(name);
    const current = usePlaceReaderStore.getState().target;
    if (current?.kind === 'province' && current.name === name) {
      const patched: ReaderTarget = { kind: 'province', name, wiki };
      usePlaceReaderStore.setState({ target: patched });
    }
  } catch {
    // Lien Wikipédia indisponible : la frise reste utilisable.
  }
}

/** Ouvre la page Wikipédia d'une entité dans la même fenêtre. */
export async function openEntityReader(options: OpenEntityOptions): Promise<void> {
  const store = usePlaceReaderStore.getState();
  const provisional: ReaderTarget = {
    kind: 'entity',
    name: options.name,
    dimension: options.dimension,
    ...(options.id ? { id: options.id } : {}),
    ...(options.province ? { province: options.province } : {}),
    wiki: null,
  };
  store.open(provisional);
  try {
    const wiki = options.enwikiSlug
      ? await resolveEntityTarget({ name: options.name, enwikiSlug: options.enwikiSlug })
      : await resolveEntityTarget({ name: options.name });
    const current = usePlaceReaderStore.getState().target;
    if (current?.kind === 'entity' && current.name === options.name && current.dimension === options.dimension) {
      usePlaceReaderStore.setState({ target: { ...provisional, wiki } });
    }
  } catch {
    // Rien de résolu : la fenêtre affiche « non enrichi ».
  }
}
