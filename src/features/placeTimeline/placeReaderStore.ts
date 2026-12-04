/**
 * État du lecteur de lieu : une seule fenêtre, ouverte depuis le sélecteur.
 *
 * L'URL porte l'état (`reader=province|entity`, `readerValue`, `readerDim`)
 * pour que le bouton retour du navigateur ferme la fenêtre et qu'un lien
 * partagé rouvre la même cible. Le hash est réservé au routeur de l'app.
 */

import { create } from 'zustand';
import { useTrailStore } from '../navigation/trailStore';
import { useMapStore } from '../../stores/mapStore';
import { useTimelineStore } from '../../stores/timelineStore';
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
    /** Province sous l'étiquette : elle donne accès à l'onglet Frise. */
    province?: string;
    wiki: WikiTarget | null;
  };

export type ReaderTab = 'frise' | 'wiki';

interface PlaceReaderState {
  target: ReaderTarget | null;
  /** Onglet demandé à l'ouverture (« Article » ouvre directement Wikipédia). */
  tab: ReaderTab | null;
  open: (target: ReaderTarget, tab?: ReaderTab) => void;
  close: () => void;
  /** Recale l'état sur l'URL après un retour ou une avance du navigateur. */
  syncFromUrl: () => void;
}

const PARAM = 'reader';
const VALUE = 'readerValue';
const DIM = 'readerDim';
const ID = 'readerId';

/** Marque posée dans l'état d'historique quand le lecteur est ouvert. */
export const READER_STATE = 'vectemporelReader';

function writeUrl(target: ReaderTarget | null, push = false): void {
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
    const state = target ? { ...(window.history.state as object | null), [READER_STATE]: true } : null;
    // Ouvrir le lecteur crée une entrée d'historique : le retour du téléphone
    // le referme au lieu de quitter l'application.
    if (push) window.history.pushState(state, '', url.toString());
    else window.history.replaceState(state, '', url.toString());
  } catch {
    // URL non manipulable (environnement de test) : l'état en mémoire suffit.
  }
}

export const usePlaceReaderStore = create<PlaceReaderState>()((set) => ({
  target: null,
  tab: null,
  open: (target, tab) => {
    writeUrl(target, true);
    set({ target, tab: tab ?? null });
    // Fil d'Ariane : on retient où l'on était avant d'ouvrir ce lecteur.
    const viewport = useMapStore.getState().viewport;
    useTrailStore.getState().push({
      label: target.name,
      year: useTimelineStore.getState().selectedYear,
      camera: {
        lng: viewport.longitude,
        lat: viewport.latitude,
        zoom: viewport.zoom,
      },
      reader: {
        kind: target.kind,
        name: target.name,
        tab: tab ?? null,
        ...(target.kind === 'entity'
          ? { dimension: target.dimension, id: target.id }
          : {}),
      },
    });
  },
  close: () => {
    // L'état est libéré tout de suite ; l'historique suit ensuite, pour que la
    // croix et le retour matériel donnent le même résultat.
    const marked = typeof window !== 'undefined'
      && Boolean((window.history.state as Record<string, unknown> | null)?.[READER_STATE]);
    writeUrl(null);
    set({ target: null, tab: null });
    if (marked) window.history.back();
  },
  /** Applique l'état décrit par l'URL (retour ou avance dans l'historique). */
  syncFromUrl: () => {
    const fromUrl = readTargetFromUrl();
    if (!fromUrl) {
      set({ target: null, tab: null });
      return;
    }
    set({
      target: fromUrl.kind === 'province'
        ? { kind: 'province', name: fromUrl.name, wiki: null }
        : {
          kind: 'entity',
          name: fromUrl.name,
          dimension: fromUrl.dimension,
          ...(fromUrl.id ? { id: fromUrl.id } : {}),
          wiki: null,
        },
      tab: null,
    });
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
