/**
 * Fil d'Ariane : mémoire des endroits visités dans l'application.
 *
 * Chaque navigation notable (ouvrir un article, cadrer une entité depuis la
 * frise, sauter à une année) empile un état complet : année, position de la
 * carte, lecteur ouvert. On peut revenir à n'importe quel maillon sans quitter
 * l'app — ce que le bouton « retour » du téléphone ne sait pas faire au-delà
 * d'un niveau.
 */

import { create } from 'zustand';

export interface TrailStep {
  id: number;
  /** Libellé court affiché dans le fil. */
  label: string;
  year: number;
  camera: { lng: number; lat: number; zoom: number } | null;
  reader: {
    kind: 'province' | 'entity';
    name: string;
    tab: string | null;
    dimension?: 'ruler' | 'culture' | 'religion' | 'religionGeneral';
    id?: string;
    wiki?: unknown;
  } | null;
}

interface TrailState {
  steps: TrailStep[];
  /** Plus grand identifiant déjà distribué. */
  seq: number;
  push: (step: Omit<TrailStep, 'id'>) => void;
  /** Retire les maillons après `id` (comme un navigateur qui repart ailleurs). */
  truncateAfter: (id: number) => void;
  clear: () => void;
}

const MAX_STEPS = 24;

export const useTrailStore = create<TrailState>()((set) => ({
  steps: [],
  seq: 0,
  push: (step) => set((state) => {
    const last = state.steps[state.steps.length - 1];
    // Deux clics identiques ne créent pas deux maillons.
    if (last?.label === step.label && last.year === step.year) return state;
    const seq = state.seq + 1;
    const steps = [...state.steps, { ...step, id: seq }].slice(-MAX_STEPS);
    return { steps, seq };
  }),
  truncateAfter: (id) => set((state) => ({
    steps: state.steps.filter((step) => step.id <= id),
  })),
  clear: () => set({ steps: [] }),
}));
