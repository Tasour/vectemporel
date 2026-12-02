import { describe, expect, it } from 'vitest';
import {
  advanceMotion,
  advanceProgram,
  applyGestureInput,
  cancelProgram,
  clamp,
  clampCenterForSpan,
  clampCenterMs,
  createGestureState,
  createProgramState,
  decayVelocity,
  MAX_SPAN_MS,
  MIN_SPAN_MS,
  msForYear,
  normalizeWheelDelta,
  PROGRAM_MAX_MS,
  PROGRAM_MIN_MS,
  PROGRAM_ZOOM_MS,
  programDuration,
  smoothedVelocity,
  spanForSpeed,
  startProgram,
  timeShift,
  YEAR_MS,
} from './kinematics';

type Kind = 'wheel' | 'drag';

interface Sample {
  deltaPx: number;
  dtMs: number;
}

interface Simulation {
  year: number;
  spanYears: number;
  maxFrameShiftYears: number;
  frames: number;
}

/**
 * Simule exactement le chemin du composant : entrées, frames rAF intercalées,
 * puis stabilisation. `span0` est de 500 ans et l'année de départ 1000.
 */
function simulate(
  samples: Sample[],
  options: { width: number; kind: Kind; startYear?: number; settleMs?: number; lagYears?: number }
): Simulation {
  let now = 1000;
  let center = msForYear(options.startYear ?? 1000);
  let span = 500 * YEAR_MS;
  const state = createGestureState();
  // Le composant initialise aussi l'état au chargement, avant tout geste.
  state.baseSpan = span;
  state.span = span;
  state.targetSpan = span;
  state.center = center;
  state.seeded = true;
  let maxFrameShiftYears = 0;
  let frames = 0;

  const advanceUntil = (until: number): void => {
    let guard = 0;
    while (now < until && guard < 1000) {
      now += 16;
      guard += 1;
      const motion = advanceMotion(state, now);
      frames += 1;
      maxFrameShiftYears = Math.max(
        maxFrameShiftYears,
        Math.abs(motion.center - center) / YEAR_MS
      );
      center = motion.center;
      span = motion.span;
      if (!motion.active) break;
    }
    now = until;
  };

  for (const sample of samples) {
    advanceUntil(now + sample.dtMs);
    const result = applyGestureInput(state, {
      deltaPx: sample.deltaPx,
      centerMs: center - (options.lagYears ?? 0) * YEAR_MS,
      spanMs: span,
      width: options.width,
      now,
      kind: options.kind,
    });
    center = result.center;
    span = result.span;
  }

  advanceUntil(now + (options.settleMs ?? 1600));
  return {
    year: new Date(center).getFullYear(),
    spanYears: span / YEAR_MS,
    maxFrameShiftYears,
    frames,
  };
}

function burst(count: number, deltaPx: number, dtMs: number): Sample[] {
  return Array.from({ length: count }, () => ({ deltaPx, dtMs }));
}

describe('timeline kinematics — primitives', () => {
  it('widens the window only with sustained speed, and bounds it', () => {
    const base = 500 * YEAR_MS;
    expect(spanForSpeed(base, 0)).toBe(base);
    expect(spanForSpeed(base, 400)).toBe(base);
    expect(spanForSpeed(base, 800)).toBeGreaterThan(base);
    expect(spanForSpeed(base, 1200)).toBeGreaterThan(base);
    expect(spanForSpeed(base, 100_000)).toBeLessThanOrEqual(MAX_SPAN_MS);
    expect(spanForSpeed(MIN_SPAN_MS, 0)).toBeGreaterThanOrEqual(MIN_SPAN_MS);
  });

  it('keeps a 1:1 pixel-to-time mapping', () => {
    expect(timeShift(195, 390, 1000)).toBeCloseTo(500);
    expect(timeShift(100, 700, 500)).toBeCloseTo(500 / 7);
  });

  it('decays velocity and smooths wheel units', () => {
    expect(decayVelocity(1000, 0)).toBe(1000);
    expect(decayVelocity(1000, 120)).toBeLessThan(500);
    expect(smoothedVelocity(0, 100, 100)).toBeGreaterThan(0);
    expect(normalizeWheelDelta(3, 1, 390)).toBe(60);
    expect(normalizeWheelDelta(0.5, 2, 390)).toBe(195);
    expect(clamp(5, 0, 3)).toBe(3);
  });

  it('clamps the whole window, not only its center', () => {
    const half = (500 * YEAR_MS) / 2;
    const min = msForYear(-2250) + half;
    const max = msForYear(2250) - half;
    expect(Math.abs(clampCenterForSpan(msForYear(-1999), 500 * YEAR_MS) - min)).toBeLessThan(2 * YEAR_MS);
    expect(Math.abs(clampCenterForSpan(msForYear(1999), 500 * YEAR_MS) - max)).toBeLessThan(2 * YEAR_MS);
    expect(clampCenterMs(msForYear(5000))).toBe(msForYear(2000));
  });
});

describe('timeline ergonomics — calibrated gestures', () => {
  it('one wheel notch translates precisely and does not zoom', () => {
    const result = simulate([{ deltaPx: 100, dtMs: 16 }], { width: 390, kind: 'wheel' });
    const shift = result.year - 1000;
    expect(shift).toBeGreaterThan(60);
    expect(shift).toBeLessThan(90);
    expect(result.spanYears / 500).toBeLessThan(1.02);
    expect(result.maxFrameShiftYears).toBeLessThan(50);
  });

  it('three rapid notches move further and start widening the window', () => {
    const result = simulate(burst(3, 100, 40), { width: 390, kind: 'wheel' });
    const shift = result.year - 1000;
    expect(shift).toBeGreaterThan(250);
    expect(shift).toBeLessThan(450);
    expect(result.spanYears / 500).toBeGreaterThan(1.2);
    expect(result.spanYears / 500).toBeLessThan(1.6);
  });

  it('a fast burst reaches a distant year and zooms out without runaway', () => {
    const result = simulate(burst(10, 100, 12), { width: 390, kind: 'wheel' });
    const shift = result.year - 1000;
    expect(shift).toBeGreaterThan(600);
    expect(result.spanYears / 500).toBeGreaterThan(1.45);
    expect(result.maxFrameShiftYears).toBeLessThan(result.spanYears * 0.2);
  });

  it('a slow 100px drag stays 1:1 on mobile', () => {
    const result = simulate(burst(10, 10, 16), { width: 390, kind: 'drag' });
    expect(result.year - 1000).toBeLessThanOrEqual(-123);
    expect(result.year - 1000).toBeGreaterThanOrEqual(-133);
    expect(result.spanYears / 500).toBeLessThan(1.02);
  });

  it('a slow 100px drag stays 1:1 on desktop', () => {
    const result = simulate(burst(10, 10, 16), { width: 1658, kind: 'drag' });
    expect(result.year - 1000).toBeLessThanOrEqual(-28);
    expect(result.year - 1000).toBeGreaterThanOrEqual(-34);
  });

  it('a fast flick zooms out and coasts less than one window', () => {
    const result = simulate(burst(6, 50, 16), { width: 390, kind: 'drag' });
    expect(1000 - result.year).toBeGreaterThan(300);
    expect(result.spanYears / 500).toBeGreaterThan(1.25);
    expect(result.maxFrameShiftYears).toBeLessThan(result.spanYears * 0.2);
  });

  it('fine mode clamps the window to one year per pixel', () => {
    const state = createGestureState();
    state.baseSpan = 500 * YEAR_MS;
    state.span = 500 * YEAR_MS;
    state.targetSpan = state.baseSpan;
    state.center = msForYear(1000);
    state.seeded = true;
    const width = 390;
    let now = 1000;
    for (let index = 0; index < 10; index += 1) {
      now += 16;
      applyGestureInput(state, {
        deltaPx: 1,
        centerMs: state.center,
        spanMs: state.span,
        width,
        now,
        kind: 'drag',
        fine: true,
      });
      advanceMotion(state, now + 16);
    }
    expect(state.targetSpan / YEAR_MS).toBeLessThanOrEqual(width);
    expect(Math.abs(new Date(state.center).getFullYear() - 1000)).toBeLessThanOrEqual(3);
  });

  it('never rewinds when the reported window lags behind the gesture', () => {
    const samples = burst(10, 20, 30);
    const lagged = simulate(samples, { width: 390, kind: 'drag', lagYears: 120 });
    const reference = simulate(samples, { width: 390, kind: 'drag' });
    expect(lagged.year).toBeLessThanOrEqual(1000);
    expect(Math.abs(lagged.year - reference.year)).toBeLessThan(20);
  });

  it('drag and wheel share the same direction', () => {
    const forwards = simulate(burst(8, 30, 20), { width: 390, kind: 'drag' });
    const backwards = simulate(burst(8, -30, 20), { width: 390, kind: 'drag' });
    expect(forwards.year).toBeLessThan(1000);
    expect(backwards.year).toBeGreaterThan(1000);
    expect(Math.abs(forwards.year - 1000)).toBeCloseTo(Math.abs(backwards.year - 1000), -1);
  });

  it('never leaves the selectable range, even under a long burst', () => {
    const forwards = simulate(burst(40, 100, 12), { width: 390, kind: 'wheel' });
    const backwards = simulate(burst(40, -100, 12), { width: 390, kind: 'wheel' });
    expect(forwards.year).toBeLessThanOrEqual(2000);
    expect(backwards.year).toBeGreaterThanOrEqual(-2000);
    expect(forwards.spanYears).toBeLessThanOrEqual(MAX_SPAN_MS / YEAR_MS);
  });

  it('commande externe : le trait ne bouge pas, la fenêtre anime vers l’année', () => {
    const state = createProgramState();
    const from = msForYear(1000);
    const to = msForYear(1500);
    startProgram(state, {
      fromCenter: from,
      toCenter: to,
      fromSpan: 500 * YEAR_MS,
      toSpan: 500 * YEAR_MS,
      width: 1658,
      now: 0,
    });
    let previous = from;
    let frames = 0;
    for (let now = 0; now <= state.duration + 32; now += 16) {
      const motion = advanceProgram(state, now);
      frames += 1;
      expect(motion.center).toBeGreaterThanOrEqual(from - 1);
      expect(motion.center).toBeLessThanOrEqual(to + 1);
      expect(motion.center).toBeGreaterThanOrEqual(previous - 1);
      previous = motion.center;
    }
    expect(frames).toBeLessThan(60);
    expect(state.active).toBe(false);
    expect(state.toCenter).toBe(to);
  });

  it('commande externe : durée bornée et croissante avec la distance', () => {
    const span = 500 * YEAR_MS;
    const short = programDuration(msForYear(1000), msForYear(1010), span, 1658);
    const long = programDuration(msForYear(1000), msForYear(1500), span, 1658);
    expect(short).toBeGreaterThanOrEqual(PROGRAM_MIN_MS);
    expect(long).toBeLessThanOrEqual(PROGRAM_MAX_MS);
    expect(long).toBeGreaterThan(short);
  });

  it('commande externe : le zoom garde le centre strictement fixe', () => {
    const state = createProgramState();
    const center = msForYear(1200);
    startProgram(state, {
      fromCenter: center,
      toCenter: center,
      fromSpan: 500 * YEAR_MS,
      toSpan: 1000 * YEAR_MS,
      width: 1658,
      now: 0,
      duration: PROGRAM_ZOOM_MS,
    });
    const middle = advanceProgram(state, PROGRAM_ZOOM_MS / 2);
    expect(middle.center).toBe(center);
    expect(middle.span).toBeGreaterThan(500 * YEAR_MS);
    expect(middle.span).toBeLessThan(1000 * YEAR_MS);
  });

  it('commande externe : annulation figée sur l’état courant', () => {
    const state = createProgramState();
    startProgram(state, {
      fromCenter: msForYear(1000),
      toCenter: msForYear(1400),
      fromSpan: 500 * YEAR_MS,
      toSpan: 500 * YEAR_MS,
      width: 1658,
      now: 0,
    });
    const middle = advanceProgram(state, 200);
    cancelProgram(state, middle.center, middle.span);
    const after = advanceProgram(state, 5000);
    expect(after.active).toBe(false);
    expect(after.center).toBe(middle.center);
    expect(after.span).toBe(middle.span);
  });

  it('commande externe : cible bornée aux extrémités', () => {
    const state = createProgramState();
    startProgram(state, {
      fromCenter: msForYear(1000),
      toCenter: msForYear(5000),
      fromSpan: 500 * YEAR_MS,
      toSpan: 500 * YEAR_MS,
      width: 1658,
      now: 0,
    });
    expect(new Date(state.toCenter).getFullYear()).toBe(2000);
  });

  it('settles within one second after the last input', () => {
    const result = simulate(burst(5, 100, 20), {
      width: 390,
      kind: 'wheel',
      settleMs: 1000,
    });
    expect(result.maxFrameShiftYears).toBeLessThan(result.spanYears * 0.2);
    expect(result.frames).toBeLessThan(80);
  });
});
