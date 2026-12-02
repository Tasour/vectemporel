/**
 * Pilote d'année : **une seule autorité** sur le chargement des données.
 *
 * Deux sources l'alimentent :
 * - les frames de la frise (geste ou translation programmée), à la rAF ;
 * - le store `timelineStore`, pour les changements hors geste (URL, autoplay,
 *   atterrissage, clic sur une province).
 *
 * Pendant un geste, il vise l'année **prédite** (`c + v·H`), la borne à la
 * fenêtre visible, interdit tout retour à contre-sens, et n'écrit le store
 * qu'à l'atterrissage — via la timeline, qui appelle `setYear` une seule fois.
 */

import { useMapStore } from '../../stores/mapStore';
import { MAX_YEAR, MIN_YEAR, useTimelineStore } from '../../stores/timelineStore';
import { updateYearInURL } from '../../utils/mapUtils';
import {
  clampLead,
  createLatency,
  minDeltaYears,
  nextInterval,
  predictYear,
  ratchetYear,
  updateLatency,
  type LatencyEstimate,
} from './convergence';
import { subscribeTimelineFrame } from './timelineSignal';

/**
 * Démarre le pilote. Retourne la fonction d'arrêt (React StrictMode monte et
 * démonte deux fois en développement).
 */
export function startYearDriver(): () => void {
  let applied: number | null = null;
  let latency: LatencyEstimate = createLatency();
  let interval = 1;
  let goodFrames = 0;
  let framesSinceCommit = 0;
  let lastFrameAt = 0;
  let direction = 0;

  const measure = (started: number): void => {
    latency = updateLatency(latency, performance.now() - started);
  };

  /** Charge les provinces d'une année, sans jamais reculer devant un commit. */
  const applyArea = (year: number): void => {
    if (year === applied) return;
    applied = year;
    const started = performance.now();
    const result = useMapStore.getState().loadAreaData(year);
    void result.then(() => measure(started), () => measure(started));
  };

  /** Changement d'année hors geste : provinces, marqueurs et URL ensemble. */
  const commitYear = (year: number): void => {
    applyArea(year);
    void useMapStore.getState().loadMarkers(year);
    updateYearInURL(year);
  };

  let previousYear = useTimelineStore.getState().selectedYear;
  const unsubscribeStore = useTimelineStore.subscribe((state) => {
    if (state.selectedYear === previousYear) return;
    previousYear = state.selectedYear;
    // Pendant un geste, la frise publie ses frames : le store n'est pas la source.
    if (state.isGestureActive) return;
    commitYear(state.selectedYear);
  });

  const unsubscribeFrame = subscribeTimelineFrame((frame) => {
    const now = performance.now();
    const frameMs = lastFrameAt === 0 ? 16 : now - lastFrameAt;
    lastFrameAt = now;

    const cadence = nextInterval(interval, frameMs, goodFrames);
    interval = cadence.interval;
    goodFrames = cadence.goodFrames;

    if (frame.phase === 'idle') {
      framesSinceCommit = 0;
      return;
    }

    framesSinceCommit += 1;
    if (framesSinceCommit < interval) return;
    framesSinceCommit = 0;

    const current = applied ?? frame.center;
    const predicted = frame.phase === 'user'
      ? predictYear(frame.center, frame.velocity, latency.horizon)
      : frame.center;
    const lead = clampLead(frame.center, predicted, frame.span);
    if (frame.velocity !== 0) direction = Math.sign(frame.velocity);
    else if (frame.phase === 'program') direction = 0;

    const target = Math.round(
      ratchetYear(lead, current, direction, minDeltaYears(frame.span, frame.width))
    );
    // Une visée peut dépasser la fenêtre visible : on la ramène dans la plage
    // sélectionnable, sinon on décoderait des années qui n'existent pas.
    const bounded = Math.max(MIN_YEAR, Math.min(MAX_YEAR, target));
    if (bounded !== current) applyArea(bounded);
  });

  // Chargement initial : aucune frame n'a encore été publiée.
  const initial = useTimelineStore.getState().selectedYear;
  commitYear(initial);

  return () => {
    unsubscribeStore();
    unsubscribeFrame();
  };
}
