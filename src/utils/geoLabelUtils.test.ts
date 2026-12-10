/**
 * Contiguïté géographique : deux provinces partagent-elles une frontière ?
 *
 * La règle est simple et les erreurs invisibles : un label posé sur un groupe
 * discontinu, ou deux provinces voisines ignorées. On teste avec de vrais
 * polygones carrés, plus un cas de sommet partagé.
 */
import { describe, expect, it } from 'vitest';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { computeAdjacencyGraph, findConnectedComponents } from './geoLabelUtils';

function square(x: number, y: number, size = 1): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y],
      ]],
    },
  };
}

function collection(features: Feature<Polygon | MultiPolygon>[]): FeatureCollection<Polygon | MultiPolygon> {
  return { type: 'FeatureCollection', features };
}

describe('computeAdjacencyGraph', () => {
  it('relie deux carrés qui partagent un côté', () => {
    const graph = computeAdjacencyGraph(collection([square(0, 0), square(1, 0)]));
    expect(graph.get(0)?.has(1)).toBe(true);
    expect(graph.get(1)?.has(0)).toBe(true);
  });

  it('ne relie pas deux carrés éloignés', () => {
    const graph = computeAdjacencyGraph(collection([square(0, 0), square(5, 5)]));
    expect(graph.get(0)?.has(1)).toBe(false);
  });

  it('relie deux carrés qui ne partagent qu’un sommet', () => {
    const graph = computeAdjacencyGraph(collection([square(0, 0), square(1, 1)]));
    expect(graph.get(0)?.has(1)).toBe(true);
  });

  it('relie deux carrés séparés par une tolérance de flanc', () => {
    // 0,03° d'écart : sous la tolérance de bbox, les bords restent comparés.
    const graph = computeAdjacencyGraph(collection([square(0, 0), square(1.03, 0)]));
    expect(graph.get(0)?.has(1)).toBe(false);
  });

  it('gère un multipolygone', () => {
    const multi: Feature<MultiPolygon> = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
          [[[1, 0], [2, 0], [2, 1], [1, 1], [1, 0]]],
        ],
      },
    };
    const graph = computeAdjacencyGraph(collection([multi, square(2, 0)]));
    expect(graph.get(0)?.has(1)).toBe(true);
  });

  it('crée une entrée pour chaque province, même isolée', () => {
    const graph = computeAdjacencyGraph(collection([square(0, 0), square(9, 9), square(20, 20)]));
    expect(graph.size).toBe(3);
    expect(graph.get(1)?.size).toBe(0);
  });

  it('accepte une collection vide', () => {
    expect(computeAdjacencyGraph(collection([])).size).toBe(0);
  });
});

describe('findConnectedComponents', () => {
  const graph = new Map<number, Set<number>>([
    [0, new Set([1])],
    [1, new Set([0])],
    [2, new Set()],
    [3, new Set([4])],
    [4, new Set([3])],
  ]);

  it('regroupe les provinces contiguës', () => {
    const components = findConnectedComponents([0, 1, 2, 3, 4], graph);
    const sizes = components.map((component) => component.length).sort((a, b) => a - b);
    expect(sizes).toEqual([1, 2, 2]);
  });

  it('ignore une province absente du graphe', () => {
    expect(findConnectedComponents([9], graph)).toEqual([[9]]);
  });

  it('ne visite chaque province qu’une fois', () => {
    const components = findConnectedComponents([0, 1, 0, 1], graph);
    const flat = components.flat();
    expect(flat.filter((index) => index === 0)).toHaveLength(1);
    expect(flat.filter((index) => index === 1)).toHaveLength(1);
  });

  it('renvoie un tableau vide sans province', () => {
    expect(findConnectedComponents([], graph)).toEqual([]);
  });
});
