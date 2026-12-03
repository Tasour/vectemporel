/**
 * Parité du moteur d'étiquettes.
 *
 * Le moteur ne reconstruit que les entités dont le territoire change. Ce test
 * vérifie que le résultat est **identique** à une reconstruction complète :
 * mêmes étiquettes, mêmes noms, mêmes positions, après une suite d'années.
 */

import { describe, expect, it } from 'vitest';
import type { Feature, Polygon } from 'geojson';
import { LabelEngine, type LabelInput } from './labelEngine';

function square(x: number, y: number, size = 1): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [x, y],
        [x + size, y],
        [x + size, y + size],
        [x, y + size],
        [x, y],
      ]],
    },
  };
}

/** Quatre provinces alignées, deux entités possibles par année. */
const provinces: Feature<Polygon>[] = [
  { ...square(0, 0), properties: { id: 'A' } },
  { ...square(1, 0), properties: { id: 'B' } },
  { ...square(2, 0), properties: { id: 'C' } },
  { ...square(3, 0), properties: { id: 'D' } },
];

const names = {
  nord: { name: 'Nord' },
  sud: { name: 'Sud' },
  ouest: { name: 'Ouest' },
} as Record<string, { name?: string }>;

function input(areaData: Record<string, unknown[]>): LabelInput {
  return {
    areaData,
    dimensionIndex: 0,
    dimension: 'ruler',
    metadataNames: names,
    provinces,
    adjacency: null,
  };
}

const yearOne = {
  A: ['nord', 'x', 'y', null, 0],
  B: ['nord', 'x', 'y', null, 0],
  C: ['sud', 'x', 'y', null, 0],
  D: ['sud', 'x', 'y', null, 0],
} as Record<string, unknown[]>;

const yearTwo = {
  A: ['nord', 'x', 'y', null, 0],
  B: ['ouest', 'x', 'y', null, 0],
  C: ['sud', 'x', 'y', null, 0],
  D: ['sud', 'x', 'y', null, 0],
} as Record<string, unknown[]>;

function signature(engine: LabelEngine, data: Record<string, unknown[]>): string[] {
  const output = engine.update(input(data));
  return output.labelData.features
    .map((feature) => {
      const [lng, lat] = feature.geometry.coordinates as [number, number];
      return `${feature.properties.name}|${lng.toFixed(3)}|${lat.toFixed(3)}`;
    })
    .sort();
}

describe('LabelEngine — parité avec un calcul complet', () => {
  it('produit les mêmes étiquettes après une mise à jour incrémentale', () => {
    const incremental = new LabelEngine();
    // Deux années successives : l'état interne garde la première.
    signature(incremental, yearOne);
    const afterUpdate = signature(incremental, yearTwo);

    // Un moteur neuf ne connaît que la seconde année : c'est la référence.
    const fresh = new LabelEngine();
    const reference = signature(fresh, yearTwo);

    expect(afterUpdate).toEqual(reference);
  });

  it('ne reconstruit que les entités touchées', () => {
    const engine = new LabelEngine();
    engine.update(input(yearOne));
    const second = engine.update(input(yearTwo));
    // Une seule province change de souverain : une seule entité à refaire.
    expect(second.rebuilt).toBeLessThanOrEqual(2);
    expect(second.rebuilt).toBeGreaterThan(0);
  });

  it('ne reconstruit rien quand rien ne change', () => {
    const engine = new LabelEngine();
    engine.update(input(yearOne));
    const again = engine.update(input(yearOne));
    expect(again.rebuilt).toBe(0);
  });

  it('oublie une entité qui n’a plus de territoire', () => {
    const engine = new LabelEngine();
    engine.update(input(yearOne));
    const empty = engine.update(input({
      A: ['', 'x', 'y', null, 0],
      B: ['', 'x', 'y', null, 0],
      C: ['', 'x', 'y', null, 0],
      D: ['', 'x', 'y', null, 0],
    }));
    expect(empty.labelData.features).toHaveLength(0);
  });

  it('déduplique les noms identiques', () => {
    const engine = new LabelEngine();
    const output = engine.update(input({
      A: ['nord', 'x', 'y', null, 0],
      B: ['nord', 'x', 'y', null, 0],
      C: ['nord', 'x', 'y', null, 0],
      D: ['nord', 'x', 'y', null, 0],
    }));
    const namesShown = output.labelData.features.map((feature) => feature.properties.name);
    expect(new Set(namesShown).size).toBe(namesShown.length);
  });
});
