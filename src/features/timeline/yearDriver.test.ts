import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMapStore } from '../../stores/mapStore';
import { useTimelineStore } from '../../stores/timelineStore';
import { publishTimelineFrame, resetTimelineFrame } from './timelineSignal';
import { startYearDriver } from './yearDriver';

describe('yearDriver — une seule autorité de chargement', () => {
  const loadAreaData = vi.fn((_year: number) => Promise.resolve(null));
  const loadMarkers = vi.fn((_year: number) => Promise.resolve([]));
  const flushGestureMarkers = vi.fn();
  let stop: (() => void) | null = null;

  const appliedYears = (): number[] => loadAreaData.mock.calls.map((call) => call[0]);

  beforeEach(() => {
    loadAreaData.mockClear();
    loadMarkers.mockClear();
    flushGestureMarkers.mockClear();
    resetTimelineFrame();
    useMapStore.setState({ loadAreaData, loadMarkers, flushGestureMarkers } as never);
    useTimelineStore.setState({ selectedYear: 1000, isGestureActive: true });
  });

  afterEach(() => {
    stop?.();
    stop = null;
  });

  it('charge l’année initiale dès le démarrage', () => {
    stop = startYearDriver();
    expect(loadAreaData).toHaveBeenCalledWith(1000);
    expect(loadMarkers).toHaveBeenCalledWith(1000);
  });

  it('vise devant le doigt pendant le geste', () => {
    stop = startYearDriver();
    publishTimelineFrame({ center: 1010, span: 500, velocity: 200, width: 1000, phase: 'user' });
    const years = appliedYears();
    const last = years[years.length - 1];
    expect(last).toBeGreaterThan(1010);
    // Horizon initial 40 ms → +8 ans, borné à 35 % du span.
    expect(last).toBeLessThanOrEqual(1010 + 500 * 0.35);
  });

  it('n’écrit jamais le store pendant le geste', () => {
    stop = startYearDriver();
    publishTimelineFrame({ center: 1200, span: 500, velocity: 400, width: 1000, phase: 'user' });
    expect(useTimelineStore.getState().selectedYear).toBe(1000);
  });

  it('ne recule pas quand la cible est derrière la carte', () => {
    stop = startYearDriver();
    publishTimelineFrame({ center: 1100, span: 500, velocity: 300, width: 1000, phase: 'user' });
    const afterForward = appliedYears().length;
    // Même geste (vitesse positive) mais une frame plus ancienne : doit être ignorée.
    publishTimelineFrame({ center: 1010, span: 500, velocity: 300, width: 1000, phase: 'user' });
    expect(appliedYears().length).toBe(afterForward);
  });

  it('borne la visée à la plage sélectionnable', () => {
    stop = startYearDriver();
    publishTimelineFrame({ center: 1990, span: 500, velocity: 3000, width: 1000, phase: 'user' });
    const years = appliedYears();
    expect(Math.max(...years)).toBeLessThanOrEqual(2000);
  });

  it('applique l’année exacte au changement de store hors geste', () => {
    stop = startYearDriver();
    useTimelineStore.setState({ isGestureActive: false, selectedYear: 1500 });
    expect(loadAreaData).toHaveBeenCalledWith(1500);
    expect(loadMarkers).toHaveBeenCalledWith(1500);
  });

  it('arrête d’écouter après stop()', () => {
    stop = startYearDriver();
    stop();
    stop = null;
    const before = appliedYears().length;
    publishTimelineFrame({ center: 1300, span: 500, velocity: 300, width: 1000, phase: 'user' });
    expect(appliedYears().length).toBe(before);
  });
});
