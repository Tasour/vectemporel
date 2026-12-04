/**
 * Progression persistée d'un parcours : solde, scores, journal.
 *
 * Le stockage est volontairement simple (`localStorage`, une clé par parcours)
 * : le volume tient en quelques dizaines de kilo-octets et la lecture est
 * synchrone au démarrage. Les tentatives de quizz, elles, ne sont pas
 * persistées — seul le meilleur score l'est.
 */
import { create } from 'zustand';
import {
  type EconomyState,
  type Transaction,
  buyCosmetic,
  initialEconomy,
  submitAttempt,
  unlockBlock,
  unlockModule,
} from './economy';
import type { BlockRef, Parcours } from './types';

const STORAGE_PREFIX = 'vectemporel-parcours-v1:';

interface Stored {
  version: number;
  state: EconomyState;
}

function storageKey(slug: string): string {
  return `${STORAGE_PREFIX}${slug}`;
}

/** Lit l'état sauvegardé, ou la dotation initiale s'il est absent/illisible. */
export function loadEconomy(slug: string, version: number): EconomyState {
  if (typeof globalThis.localStorage === 'undefined') return initialEconomy();
  try {
    const raw = localStorage.getItem(storageKey(slug));
    if (!raw) return initialEconomy();
    const parsed = JSON.parse(raw) as Stored;
    // Une version de contenu différente invalide la progression : les blocs
    // ont pu être renommés, et un solde calculé sur l'ancien arbre mentirait.
    if (parsed.version !== version) return initialEconomy();
    return parsed.state;
  } catch {
    return initialEconomy();
  }
}

export function saveEconomy(slug: string, version: number, state: EconomyState): void {
  if (typeof globalThis.localStorage === 'undefined') return;
  try {
    localStorage.setItem(storageKey(slug), JSON.stringify({ version, state } satisfies Stored));
  } catch {
    // Quota plein ou mode privé : la session reste jouable, sans persistance.
  }
}

interface ParcoursStore {
  slug: string | null;
  version: number;
  state: EconomyState;
  /** Charge (ou recharge) la progression d'un parcours. */
  open: (parcours: Parcours) => void;
  buyModule: (moduleId: string) => string | null;
  buyBlock: (parcours: Parcours, ref: BlockRef) => string | null;
  attempt: (parcours: Parcours, ref: BlockRef, score: number) => Transaction[];
  /** Retient le bloc ouvert, pour proposer « Reprendre » au retour. */
  markOpened: (blockId: string) => void;
  /** Achat d'un objet de la boutique (thème, sceau). */
  buyCosmetic: (id: string) => string | null;
  /** Enregistre les réponses d'une tentative, pour repérer les questions ambiguës. */
  recordAnswers: (
    blockId: string,
    items: { key: string; correct: boolean }[],
  ) => void;
  reset: () => void;
}

export const useParcoursStore = create<ParcoursStore>((set, get) => ({
  slug: null,
  version: 0,
  state: initialEconomy(),

  open: (parcours) => {
    const state = loadEconomy(parcours.slug, parcours.version);
    set({ slug: parcours.slug, version: parcours.version, state });
  },

  buyModule: (moduleId) => {
    const { state, slug, version } = get();
    const result = unlockModule(state, moduleId);
    if (result.refused) return result.refused;
    if (slug) saveEconomy(slug, version, result.state);
    set({ state: result.state });
    return null;
  },

  buyBlock: (parcours, ref) => {
    const { state, slug, version } = get();
    const result = unlockBlock(state, parcours, ref);
    if (result.refused) return result.refused;
    if (slug) saveEconomy(slug, version, result.state);
    set({ state: result.state });
    return null;
  },

  attempt: (parcours, ref, score) => {
    const { state, slug, version } = get();
    const result = submitAttempt(state, parcours, ref, score);
    if (slug) saveEconomy(slug, version, result.state);
    set({ state: result.state });
    return result.earned;
  },

  buyCosmetic: (id) => {
    const { state, slug, version } = get();
    const result = buyCosmetic(state, id);
    if (result.refused) return result.refused;
    if (slug) saveEconomy(slug, version, result.state);
    set({ state: result.state });
    return null;
  },

  recordAnswers: (blockId, items) => {
    const { state, slug, version } = get();
    if (items.length === 0) return;
    const stats = { ...(state.questionStats ?? {}) };
    for (const item of items) {
      const previous = stats[item.key] ?? { seen: 0, wrong: 0, blockId };
      stats[item.key] = {
        seen: previous.seen + 1,
        wrong: previous.wrong + (item.correct ? 0 : 1),
        blockId,
      };
    }
    const next = { ...state, questionStats: stats };
    if (slug) saveEconomy(slug, version, next);
    set({ state: next });
  },

  markOpened: (blockId) => {
    const { state, slug, version } = get();
    if (state.lastBlockId === blockId) return;
    const next = { ...state, lastBlockId: blockId };
    if (slug) saveEconomy(slug, version, next);
    set({ state: next });
  },

  reset: () => {
    const { slug, version } = get();
    const state = initialEconomy();
    if (slug) saveEconomy(slug, version, state);
    set({ state });
  },
}));
