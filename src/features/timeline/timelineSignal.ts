/**
 * Canal de la frise, hors React.
 *
 * La timeline publie une intention par frame ; la carte s'y abonne sans
 * provoquer de rendu. C'est ce canal qui rend la séparation
 * « volonté (immédiate) / état (en retard assumé) » possible : pendant un
 * geste, `selectedYear` n'est plus écrit du tout dans le store.
 */

export type TimelinePhase = 'idle' | 'user' | 'program';

export interface TimelineFrameSignal {
  /** Année au centre de la fenêtre (décimale : la frise est continue). */
  center: number;
  /** Largeur de fenêtre en années. */
  span: number;
  /** Vitesse du geste en années par seconde. */
  velocity: number;
  phase: TimelinePhase;
  /** Largeur utile de la frise en pixels (conversion en années). */
  width: number;
}

type Listener = (frame: TimelineFrameSignal) => void;

let state: TimelineFrameSignal = {
  center: 1000,
  span: 500,
  velocity: 0,
  phase: 'idle',
  width: 1,
};

const listeners = new Set<Listener>();

export function publishTimelineFrame(patch: Partial<TimelineFrameSignal>): void {
  state = { ...state, ...patch };
  // Copie : un abonné peut se désabonner pendant la notification.
  for (const listener of Array.from(listeners)) listener(state);
}

export function getTimelineFrame(): TimelineFrameSignal {
  return state;
}

export function subscribeTimelineFrame(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Réservé aux tests : remet le canal dans son état initial. */
export function resetTimelineFrame(): void {
  state = { center: 1000, span: 500, velocity: 0, phase: 'idle', width: 1 };
  listeners.clear();
}
