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
import { hasVisualChange, loadYearIndex, type YearDimension } from '../map/yearIndex';

/** La couleur active décide de ce qui est visible sur la carte. */
function activeDimension(): YearDimension {
  const color = useMapStore.getState().activeColor;
  if (color === 'culture') return 'culture';
  if (color === 'religion' || color === 'religionGeneral') return 'religion';
  if (color === 'population') return 'population';
  return 'ruler';
}

/** Année dont les données sont réellement chargées (peut être en retard). */
let loadedYear: number | null = null;

/** L'année affichée mais non chargée : le survol s'en sert pour se rafraîchir. */
export function getLoadedYear(): number | null {
  return loadedYear;
}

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

  /**
   * Charge les provinces d'une année, sauf si la carte ne change pas : dans un
   * intervalle sans événement, avancer d'un an ne doit coûter ni requête ni
   * repeint. C'est tout l'intérêt de la frise au pas d'un an.
   */
  const applyArea = (year: number, force = false): void => {
    if (year === applied) return;
    if (!force && loadedYear !== null && !hasVisualChange(loadedYear, year, activeDimension())) {
      return;
    }
    applied = year;
    loadedYear = year;
    const started = performance.now();
    const result = useMapStore.getState().loadAreaData(year);
    void result.then(() => measure(started), () => measure(started));
  };

  /** Recharge l'année affichée même si sa teinte n'a pas changé (survol). */
  const refreshForDetail = (): void => {
    const year = useTimelineStore.getState().selectedYear;
    if (loadedYear === year) return;
    applied = year;
    loadedYear = year;
    void useMapStore.getState().loadAreaData(year);
  };

  // Les marqueurs changent presque chaque année : ils ne doivent jamais
  // retarder la frise, donc ils partent après un court silence.
  let markersTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleMarkers = (year: number): void => {
    if (markersTimer !== null) clearTimeout(markersTimer);
    markersTimer = setTimeout(() => {
      markersTimer = null;
      void useMapStore.getState().loadMarkers(year);
    }, 220);
  };

  /** Changement d'année hors geste : provinces, marqueurs et URL ensemble. */
  const commitYear = (year: number): void => {
    applyArea(year);
    scheduleMarkers(year);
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
  void loadYearIndex();
  commitYear(initial);

  // Le survol montre quatre champs alors que la carte n'en colore qu'un : si
  // l'année affichée n'est pas chargée, on la charge au moment du détail.
  const unsubscribeHover = useMapStore.subscribe((state, previous) => {
    const becameHovered = state.hoveredProvinceId !== null && previous.hoveredProvinceId === null;
    if (becameHovered) refreshForDetail();
  });

  return () => {
    unsubscribeStore();
    unsubscribeFrame();
    unsubscribeHover();
    if (markersTimer !== null) clearTimeout(markersTimer);
  };
}
