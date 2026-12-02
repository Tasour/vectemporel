/**
 * Convergence : la carte suit la frise sans jamais la ralentir.
 *
 * La timeline est le **producteur** (la volonté de l'utilisateur), la carte le
 * **consommateur** (l'état affiché). Le consommateur vise non pas l'année
 * courante mais là où sera le doigt quand le rendu atterrira, et il ne peut
 * jamais aller à contre-sens du geste.
 *
 * Toutes les fonctions de ce module sont pures et déterministes : elles se
 * testent sans DOM ni horloge réelle.
 */

/** Estimation de la latence d'un commit (décodage + application). */
export interface LatencyEstimate {
  /** Moyenne lissée, en ms. */
  mean: number;
  /** Second moment (E[x²]) pour le calcul de l'écart-type. */
  secondMoment: number;
  /** Écart-type courant, en ms. */
  deviation: number;
  /** Horizon de visée : moyenne + écart-type, borné. */
  horizon: number;
  samples: number;
}

export const LATENCY_ALPHA = 0.2;
export const HORIZON_MIN_MS = 40;
export const HORIZON_MAX_MS = 300;

/** La visée ne peut pas dépasser cette fraction de la fenêtre autour du centre. */
export const LEAD_MAX_RATIO = 0.35;

/** Déplacement minimal, en pixels, pour justifier un commit. */
export const MIN_DELTA_PX = 1.5;

/** Au-delà, une frame est considérée comme coûteuse : on espace les commits. */
export const FRAME_BUDGET_MS = 22;
/** En dessous, la frame est confortable : on peut resserrer. */
export const FRAME_SLACK_MS = 12;
/** Nombre de frames confortables avant de resserrer d'un cran. */
export const GOOD_FRAMES_TO_TIGHTEN = 8;
/** Nombre maximal de frames entre deux commits. */
export const MAX_COMMIT_INTERVAL = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function createLatency(initialMs = 40): LatencyEstimate {
  const mean = initialMs;
  return {
    mean,
    secondMoment: mean * mean,
    deviation: 0,
    horizon: clamp(mean, HORIZON_MIN_MS, HORIZON_MAX_MS),
    samples: 0,
  };
}

/**
 * Intègre une mesure de coût. On garde moyenne **et** écart-type : un commit
 * irrégulier doit viser plus loin qu'un commit régulier de même moyenne.
 */
export function updateLatency(prev: LatencyEstimate, sampleMs: number): LatencyEstimate {
  const sample = clamp(sampleMs, 0, 500);
  const mean = prev.mean + LATENCY_ALPHA * (sample - prev.mean);
  const secondMoment = prev.secondMoment + LATENCY_ALPHA * (sample * sample - prev.secondMoment);
  const variance = Math.max(0, secondMoment - mean * mean);
  const deviation = Math.sqrt(variance);
  return {
    mean,
    secondMoment,
    deviation,
    horizon: clamp(mean + deviation, HORIZON_MIN_MS, HORIZON_MAX_MS),
    samples: prev.samples + 1,
  };
}

/** Année prédite quand le rendu atterrira : `c + v·H`. */
export function predictYear(
  centerYear: number,
  velocityYearsPerSecond: number,
  horizonMs: number
): number {
  return centerYear + (velocityYearsPerSecond * horizonMs) / 1000;
}

/** La visée reste dans la fenêtre visible : au plus ±35 % du span. */
export function clampLead(centerYear: number, predictedYear: number, spanYears: number): number {
  const maxLead = Math.max(0, spanYears) * LEAD_MAX_RATIO;
  return clamp(predictedYear, centerYear - maxLead, centerYear + maxLead);
}

/**
 * Ratchet directionnel : la carte ne peut pas reculer quand l'utilisateur
 * avance. `direction` vaut +1 (futur), −1 (passé) ou 0 (arrêt).
 */
export function ratchetYear(
  target: number,
  applied: number,
  direction: number,
  minDelta: number
): number {
  const delta = target - applied;
  if (direction !== 0 && delta * direction < 0) return applied;
  if (Math.abs(delta) < minDelta) return applied;
  return target;
}

/** Déplacement minimal en années : 1,5 px converti à l'échelle courante. */
export function minDeltaYears(spanYears: number, widthPx: number): number {
  const perPx = spanYears / Math.max(widthPx, 1);
  return Math.max(1, perPx * MIN_DELTA_PX);
}

/**
 * Cadence adaptative : un commit toutes les `interval` frames.
 * Frame coûteuse → on double ; frames confortables répétées → on resserre.
 */
export function nextInterval(
  interval: number,
  frameMs: number,
  goodFrames: number
): { interval: number; goodFrames: number } {
  if (frameMs > FRAME_BUDGET_MS) {
    return { interval: Math.min(Math.max(interval, 1) * 2, MAX_COMMIT_INTERVAL), goodFrames: 0 };
  }
  if (frameMs < FRAME_SLACK_MS && interval > 1) {
    const good = goodFrames + 1;
    if (good >= GOOD_FRAMES_TO_TIGHTEN) {
      return { interval: interval - 1, goodFrames: 0 };
    }
    return { interval, goodFrames: good };
  }
  return { interval, goodFrames: 0 };
}
