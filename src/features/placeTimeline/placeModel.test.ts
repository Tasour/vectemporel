import { describe, expect, it } from 'vitest';
import type { EntityMetadata, Marker } from '../../api/types';
import type { AtlasSeriesPoint } from '../atlasPack/atlasPack';
import { buildPlacePayload, markerDistanceKm, PLACE_END, type NearbyMarker } from './placeModel';

const metadata = {
  ruler: {
    rome: { name: 'Roman Republic', color: 'rgb(200,0,0)' },
    france: { name: 'France', color: 'rgb(0,0,200)' },
    kingdom: { name: 'Kingdom of France', color: 'rgb(0,0,150)' },
  },
  culture: {
    ligures: { name: 'Ligures', color: 'rgb(1,2,3)' },
    arpitan: { name: 'Arpitan', color: 'rgb(4,5,6)' },
    unknown_people: { name: 'Peuple inconnu', color: 'rgb(7,8,9)' },
  },
  religion: {
    druidism: { name: 'Druidism', color: 'rgb(9,9,9)', parent: 'paganism' },
    catholicism: { name: 'Catholicism', color: 'rgb(8,8,8)', parent: 'christianity' },
    christianity: { name: 'CHRISTIANITY', color: 'rgb(7,7,7)', parent: 'christianity' },
  },
  religionGeneral: {
    paganism: { name: 'Paganism', color: 'rgb(5,5,5)' },
    christianity: { name: 'Christianity', color: 'rgb(6,6,6)' },
  },
  province: {},
} as unknown as EntityMetadata;

function point(year: number, data: [string, string, string, string | null, number] | null): AtlasSeriesPoint {
  return { year, data };
}

/** Série minimale : un changement par couche, puis une fin de données. */
const series: AtlasSeriesPoint[] = [
  point(-2000, ['rome', 'ligures', 'druidism', 'Arelate', 1000]),
  point(-121, ['rome', 'ligures', 'druidism', 'Arelate', 1000]),
  point(-120, ['france', 'arpitan', 'catholicism', 'Lugdunum', 2000]),
  point(-119, ['france', 'arpitan', 'christianity', 'Lugdunum', 2000]),
  point(0, [null as unknown as string, 'arpitan', 'catholicism', 'Lugdunum', 2000]),
  point(1, ['kingdom', 'unknown_people', 'catholicism', 'Lugdunum', 2000]),
  point(PLACE_END, ['kingdom', 'unknown_people', 'catholicism', 'Lugdunum', 2000]),
];

const marker: Marker = {
  _id: 'm1',
  name: 'Bataille de Grenoble',
  type: 'battle',
  year: -120,
  coo: [5.72, 45.19],
};

const nearby: NearbyMarker[] = [{ marker, distanceKm: 3 }];

function build(overrides: Partial<Parameters<typeof buildPlacePayload>[0]> = {}) {
  return buildPlacePayload({
    lat: 45.1885,
    lon: 5.7245,
    province: 'Dauphiné',
    year: -120,
    series,
    metadata,
    markers: nearby,
    markerRadiusKm: 25,
    ...overrides,
  });
}

describe('placeModel — couches', () => {
  it('produit les cinq couches attendues', () => {
    const payload = build();
    expect(payload.lanes.map((lane) => lane.id)).toEqual(['sov', 'lng', 'cul', 'rel', 'foi']);
  });

  it('découpe le souverain en segments datés', () => {
    const payload = build();
    const sov = payload.segs.filter((segment) => segment.lane === 'sov');
    expect(sov.map((segment) => segment.name)).toEqual(['Roman Republic', 'France', 'Kingdom of France']);
    expect(sov[0]?.start).toBe(-2000);
    expect(sov[0]?.end).toBe(-120);
    expect(sov[2]?.end).toBe(PLACE_END + 1);
  });

  it('ne relie pas deux segments séparés par un trou de données', () => {
    const payload = build();
    const sov = payload.segs.filter((segment) => segment.lane === 'sov');
    // -120 → 0 est un trou : le segment « Kingdom of France » n'a pas de parent.
    expect(sov[2]?.p).toBeUndefined();
    expect(sov[1]?.p).toBe(sov[0]?.id);
  });

  it('dérive la religion générale du parent de la confession', () => {
    const payload = build();
    const rel = payload.segs.filter((segment) => segment.lane === 'rel');
    expect(rel.map((segment) => segment.name)).toEqual(['Paganism', 'Christianity']);
    const foi = payload.segs.filter((segment) => segment.lane === 'foi');
    expect(foi.map((segment) => segment.name)).toEqual(['Druidism', 'Catholicism', 'CHRISTIANITY', 'Catholicism']);
  });

  it('traite « France » puis « Kingdom of France » comme la même entité (mineur)', () => {
    const payload = build();
    const sov = payload.segs.filter((segment) => segment.lane === 'sov');
    expect(sov[0]?.lv).toBe('major');
    expect(sov[2]?.lv).toBe('minor');
  });

  it('marque une langue seulement pour une culture ethno-linguistique connue', () => {
    const payload = build();
    const lng = payload.segs.filter((segment) => segment.lane === 'lng');
    expect(lng.map((segment) => segment.name)).toEqual(['Ligure', 'Francoprovençal']);
    expect(lng[0]?.start).toBe(-2000);
    expect(lng[1]?.start).toBe(-120);
  });

  it('signale une confession générique sans créer de retour en arrière', () => {
    // 341 : « Christianity » (famille) intercalé entre deux « Catholicism ».
    const mixed: AtlasSeriesPoint[] = [
      point(-2000, ['rome', 'ligures', 'druidism', 'Arelate', 1000]),
      point(0, ['rome', 'ligures', 'catholicism', 'Arelate', 1000]),
      point(300, ['rome', 'ligures', 'christianity', 'Arelate', 1000]),
      point(400, ['rome', 'ligures', 'catholicism', 'Arelate', 1000]),
      point(PLACE_END, ['rome', 'ligures', 'catholicism', 'Arelate', 1000]),
    ];
    const payload = build({ series: mixed });
    const foi = payload.segs.filter((segment) => segment.lane === 'foi');
    const generic = foi.find((segment) => segment.generic === true);
    expect(generic?.name).toBe('CHRISTIANITY');
    expect(generic?.lv).toBe('patch');
  });

  it('écarte une couche au changement annuel et l’annonce instable', () => {
    // Culture qui change chaque année : 4 000 segments, illisible en branches.
    const noisy: AtlasSeriesPoint[] = [];
    for (let year = -2000; year <= PLACE_END; year += 1) {
      noisy.push(point(year, ['france', `c${String(year)}`, 'catholicism', 'Lugdunum', 1000]));
    }
    const payload = build({ series: noisy });
    const cul = payload.segs.filter((segment) => segment.lane === 'cul');
    expect(cul).toHaveLength(0);
    const prov = payload.provenance.find((entry) => entry.lane === 'cul');
    expect(prov?.level).toBe('unstable');
    expect(prov?.note).toContain('trop instable');
  });

  it('signale une couche langue heuristique et une couche absente', () => {
    const payload = build();
    const lngProv = payload.provenance.find((entry) => entry.lane === 'lng');
    expect(lngProv?.level).toBe('heuristic');
    const culProv = payload.provenance.find((entry) => entry.lane === 'cul');
    expect(culProv?.level).toBe('data');
  });
});

describe('placeModel — jalons et dépendances', () => {
  it('rattache un marqueur proche au segment actif de sa couche', () => {
    const payload = build();
    expect(payload.miles).toHaveLength(1);
    const mile = payload.miles[0];
    expect(mile?.title).toBe('Bataille de Grenoble');
    const segment = payload.segs.find((item) => item.id === mile?.seg);
    expect(segment?.lane).toBe('sov');
    expect(segment?.start).toBeLessThanOrEqual(-120);
    expect(segment?.end).toBeGreaterThan(-120);
  });

  it('plafonne le nombre de jalons', () => {
    const many: NearbyMarker[] = Array.from({ length: 80 }, (_, index) => ({
      marker: { ...marker, _id: `m${String(index)}`, year: -120 },
      distanceKm: index,
    }));
    const payload = build({ markers: many });
    expect(payload.miles.length).toBe(40);
  });

  it('ignore un marqueur qui tombe dans un trou de données', () => {
    // L'année 0 est sans souverain dans la série : aucun segment à rattacher.
    const payload = build({ markers: [{ marker: { ...marker, year: 0 }, distanceKm: 2 }] });
    expect(payload.miles).toHaveLength(0);
  });

  it('ne produit que des dépendances entre couches différentes et des ids valides', () => {
    const payload = build();
    const ids = new Set(payload.segs.map((segment) => segment.id));
    for (const [from, to] of payload.deps) {
      expect(ids.has(from)).toBe(true);
      expect(ids.has(to)).toBe(true);
      const a = payload.segs.find((segment) => segment.id === from);
      const b = payload.segs.find((segment) => segment.id === to);
      expect(a?.lane).not.toBe(b?.lane);
    }
  });

  it('reste déterministe', () => {
    expect(JSON.stringify(build().segs)).toBe(JSON.stringify(build().segs));
  });

  it('expose le point, la province et la population', () => {
    const payload = build();
    expect(payload.geo.lat).toBeCloseTo(45.1885);
    expect(payload.geo.province).toBe('Dauphiné');
    expect(payload.geo.population).toBe(2000);
  });
});

describe('markerDistanceKm', () => {
  it('mesure une distance plausible', () => {
    const distance = markerDistanceKm(45.1885, 5.7245, marker);
    expect(distance).toBeLessThan(2);
  });

  it('renvoie l’infini sans coordonnées', () => {
    expect(Number.isFinite(markerDistanceKm(0, 0, { ...marker, coo: [Number.NaN, Number.NaN] }))).toBe(false);
  });
});
