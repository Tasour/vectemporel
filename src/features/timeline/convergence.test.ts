import { describe, expect, it } from 'vitest';
import {
  clampLead,
  createLatency,
  HORIZON_MAX_MS,
  HORIZON_MIN_MS,
  LEAD_MAX_RATIO,
  MAX_COMMIT_INTERVAL,
  minDeltaYears,
  nextInterval,
  predictYear,
  ratchetYear,
  updateLatency,
} from './convergence';

describe('convergence — latence mesurée', () => {
  it('converge vers la moyenne des mesures', () => {
    let latency = createLatency(10);
    for (let index = 0; index < 40; index += 1) latency = updateLatency(latency, 80);
    expect(latency.mean).toBeCloseTo(80, 0);
    expect(latency.samples).toBe(40);
  });

  it('borne l’horizon, même sur une mesure aberrante', () => {
    let latency = createLatency(40);
    latency = updateLatency(latency, 5000);
    expect(latency.horizon).toBeLessThanOrEqual(HORIZON_MAX_MS);
    latency = updateLatency(createLatency(40), 0);
    expect(latency.horizon).toBeGreaterThanOrEqual(HORIZON_MIN_MS);
  });

  it('vise plus loin quand les commits sont irréguliers', () => {
    const regular = updateLatency(updateLatency(createLatency(60), 60), 60);
    let jittery = createLatency(60);
    for (let index = 0; index < 10; index += 1) jittery = updateLatency(jittery, index % 2 === 0 ? 10 : 110);
    expect(jittery.deviation).toBeGreaterThan(regular.deviation);
    expect(jittery.horizon).toBeGreaterThan(regular.horizon);
  });
});

describe('convergence — visée', () => {
  it('avance dans le sens du geste', () => {
    expect(predictYear(1000, 200, 100)).toBeCloseTo(1020);
    expect(predictYear(1000, -200, 100)).toBeCloseTo(980);
    expect(predictYear(1000, 0, 300)).toBe(1000);
  });

  it('borne la visée à la fenêtre visible', () => {
    const span = 500;
    expect(clampLead(1000, 1400, span)).toBe(1000 + span * LEAD_MAX_RATIO);
    expect(clampLead(1000, 600, span)).toBe(1000 - span * LEAD_MAX_RATIO);
    expect(clampLead(1000, 1010, span)).toBe(1010);
  });
});

describe('convergence — ratchet directionnel', () => {
  it('interdit tout retour à contre-sens', () => {
    // La carte est à 1018, le geste va vers le futur : une cible à 1008 est
    // un retard de rendu, pas une intention.
    expect(ratchetYear(1008, 1018, 1, 1)).toBe(1018);
    expect(ratchetYear(1028, 1018, -1, 1)).toBe(1018);
  });

  it('autorise le retour quand l’utilisateur inverse', () => {
    expect(ratchetYear(1008, 1018, -1, 1)).toBe(1008);
    expect(ratchetYear(1028, 1018, 1, 1)).toBe(1028);
  });

  it('ignore les écarts sous le seuil de bruit', () => {
    expect(ratchetYear(1000.4, 1000, 1, 1)).toBe(1000);
    expect(ratchetYear(1002, 1000, 1, 1)).toBe(1002);
  });

  it('sans direction connue, applique simplement la cible', () => {
    expect(ratchetYear(990, 1000, 0, 1)).toBe(990);
  });
});

describe('convergence — seuils et cadence', () => {
  it('exige au moins un an, et davantage quand la fenêtre est large', () => {
    expect(minDeltaYears(500, 1658)).toBe(1);
    expect(minDeltaYears(40, 390)).toBe(1);
    expect(minDeltaYears(4000, 390)).toBeGreaterThan(1);
    expect(minDeltaYears(4000, 390)).toBeGreaterThan(minDeltaYears(4000, 1658));
  });

  it('espace les commits quand la frame est coûteuse', () => {
    let state = { interval: 1, goodFrames: 0 };
    state = nextInterval(state.interval, 40, state.goodFrames);
    expect(state.interval).toBe(2);
    state = nextInterval(state.interval, 40, state.goodFrames);
    expect(state.interval).toBe(4);
    for (let index = 0; index < 10; index += 1) {
      state = nextInterval(state.interval, 60, state.goodFrames);
    }
    expect(state.interval).toBe(MAX_COMMIT_INTERVAL);
  });

  it('resserre après huit frames confortables', () => {
    let state = { interval: 4, goodFrames: 0 };
    for (let index = 0; index < 7; index += 1) state = nextInterval(state.interval, 8, state.goodFrames);
    expect(state.interval).toBe(4);
    state = nextInterval(state.interval, 8, state.goodFrames);
    expect(state.interval).toBe(3);
  });
});
