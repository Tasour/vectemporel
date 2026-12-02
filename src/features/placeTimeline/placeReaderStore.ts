/**
 * État du lecteur de lieu : une seule fenêtre, ouverte depuis le sélecteur.
 *
 * L'URL porte l'état (`reader=province|entity`, `readerValue`, `readerDim`)
 * pour que le bouton retour du navigateur ferme la fenêtre et qu'un lien
 * partagé rouvre la même cible. Le hash est réservé au routeur de l'app.
 */

import { create } from 'zustand';
import type { AreaColorDimension } from '../../stores/mapStore';
import type { WikiTarget } from './wikiTarget';

export type ReaderTarget =
  | { kind: 'province'; name: string; wiki: WikiTarget | null }
  | {
    kind: 'entity';
    name: string;
    dimension: Exclude<AreaColorDimension, 'population'>;
    /** Identifiant de métadonnées : clé du corpus (`ruler:france`). */
    id?: string;
    wiki: WikiTarget | null;
  };

export type ReaderTab = 'frise' | 'wiki';

interface PlaceReaderState {
  target: ReaderTarget | null;
  /** Onglet demandé à l'ouverture (« Article » ouvre directement Wikipédia). */
  tab: ReaderTab | null;
  open: (target: ReaderTarget, tab?: ReaderTab) => void;
  close: () => void;
}

const PARAM = 'reader';
const VALUE = 'readerValue';
const DIM = 'readerDim';
const ID = 'readerId';

function writeUrl(target: ReaderTarget | null): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (target) {
      url.searchParams.set(PARAM, target.kind);
      url.searchParams.set(VALUE, target.name);
      if (target.kind === 'entity') {
        url.searchParams.set(DIM, target.dimension);
        if (target.id) url.searchParams.set(ID, target.id);
        else url.searchParams.delete(ID);
      } else {
        url.searchParams.delete(DIM);
        url.searchParams.delete(ID);
      }
    } else {
      url.searchParams.delete(PARAM);
      url.searchParams.delete(VALUE);
      url.searchParams.delete(DIM);
      url.searchParams.delete(ID);
    }
    window.history.replaceState(window.history.state, '', url.toString());
  } catch {
    // URL non manipulable (environnement de test) : l'état en mémoire suffit.
  }
}

export const usePlaceReaderStore = create<PlaceReaderState>()((set) => ({
  target: null,
  tab: null,
  open: (target, tab) => {
    writeUrl(target);
    set({ target, tab: tab ?? null });
  },
  close: () => {
    writeUrl(null);
    set({ target: null, tab: null });
  },
}));

export type ReaderFromUrl =
  | { kind: 'province'; name: string }
  | { kind: 'entity'; name: string; dimension: Exclude<AreaColorDimension, 'population'>; id?: string };

/** Lit la cible décrite par l'URL, si elle existe. */
export function readTargetFromUrl(): ReaderFromUrl | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const kind = params.get(PARAM);
    const value = params.get(VALUE);
    if (!kind || !value) return null;
    if (kind === 'province') return { kind: 'province', name: value };
    const dimension = params.get(DIM);
    const allowed: Exclude<AreaColorDimension, 'population'>[] = ['ruler', 'culture', 'religion', 'religionGeneral'];
    if (!dimension || !allowed.includes(dimension as Exclude<AreaColorDimension, 'population'>)) return null;
    const id = params.get(ID);
    return {
      kind: 'entity',
      name: value,
      dimension: dimension as Exclude<AreaColorDimension, 'population'>,
      ...(id ? { id } : {}),
    };
  } catch {
    return null;
  }
}
