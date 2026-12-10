/**
 * Pack binaire des marqueurs : lecture, bornes, cache.
 *
 * C'est un format binaire écrit à la main : une erreur d'offset ne se voit pas
 * à l'œil, elle se voit ici. Les buffers sont construits à la main pour
 * reproduire exactement le contrat du générateur.
 */
import { describe, expect, it } from 'vitest';
import { MarkersPack, getReadyMarkersPack, parseMarkersPack } from './markersPack';

const HEADER = 24;
const RECORD = 30;
const MAGIC = 0x31504d56;

function varint(value: number): number[] {
  const bytes: number[] = [];
  let rest = value;
  for (;;) {
    const byte = rest & 0x7f;
    rest >>>= 7;
    if (rest === 0) { bytes.push(byte); break; }
    bytes.push(byte | 0x80);
  }
  return bytes;
}

function stringTable(values: string[]): number[] {
  const bytes: number[] = [];
  const push = (value: number, size: number) => {
    for (let index = 0; index < size; index += 1) bytes.push((value >> (index * 8)) & 0xff);
  };
  push(values.length, 4);
  for (const value of values) {
    const encoded = new TextEncoder().encode(value);
    push(encoded.length, 2);
    bytes.push(...encoded);
  }
  return bytes;
}

interface Sample {
  year: number;
  id: number;
  name: number;
  type: number;
  start: number;
  end: number;
  lat: number;
  lon: number;
  coo: boolean;
  coo2: boolean;
}

/** Construit un pack minimal : deux années, trois marqueurs. */
function buildPack(): ArrayBuffer {
  const ids = ['a', 'b', 'c'];
  const names = ['Alpha', 'Bêta', 'Gamma'];
  const types = ['p', 'b'];

  const samples: Sample[] = [
    { year: 1000, id: 0, name: 0, type: 0, start: 1000, end: 0x7fff, lat: 48, lon: 2, coo: true, coo2: false },
    { year: 1000, id: 1, name: 1, type: 1, start: 1000, end: 1100, lat: 45, lon: 3, coo: true, coo2: true },
    { year: 1200, id: 2, name: 2, type: 0xff, start: 1200, end: 0x7fff, lat: 0, lon: 0, coo: false, coo2: false },
  ];

  const header: number[] = new Array<number>(HEADER).fill(0);
  const view = new DataView(new Uint8Array(header).buffer);
  view.setUint32(0, MAGIC, true);
  view.setInt16(6, 1000, true);
  view.setInt16(8, 1200, true);
  view.setUint16(10, 2, true);
  view.setUint32(12, samples.length, true);
  const headerBytes = [...new Uint8Array(view.buffer)];

  const strings = [...stringTable(ids), ...stringTable(names), ...stringTable(types)];

  const records: number[] = [];
  for (const sample of samples) {
    const buffer = new ArrayBuffer(RECORD);
    const record = new DataView(buffer);
    record.setUint32(0, sample.id, true);
    record.setUint32(4, sample.name, true);
    record.setFloat32(8, sample.lat, true);
    record.setFloat32(12, sample.lon, true);
    record.setFloat32(16, sample.coo2 ? sample.lat : 0, true);
    record.setFloat32(20, sample.coo2 ? sample.lon : 0, true);
    record.setInt16(24, sample.start, true);
    record.setInt16(26, sample.end, true);
    record.setUint8(28, sample.type);
    record.setUint8(29, (sample.coo2 ? 1 : 0) | (sample.coo ? 2 : 0));
    records.push(...new Uint8Array(buffer));
  }

  // Blocs : année, nombre, puis deltas d'indices encodés en varint.
  const blocks: number[] = [];
  const pushInt16 = (value: number) => { blocks.push(value & 0xff, (value >> 8) & 0xff); };
  const pushUint32 = (value: number) => {
    for (let index = 0; index < 4; index += 1) blocks.push((value >> (index * 8)) & 0xff);
  };
  pushInt16(1000); pushUint32(2); blocks.push(...varint(0), ...varint(1));
  // Le premier delta d'un bloc est l'indice absolu du premier marqueur.
  pushInt16(1200); pushUint32(1); blocks.push(...varint(2));

  return new Uint8Array([...headerBytes, ...strings, ...records, ...blocks]).buffer;
}

describe('parseMarkersPack', () => {
  it('rejette un buffer qui n’est pas un pack', () => {
    expect(() => parseMarkersPack(new ArrayBuffer(HEADER))).toThrow(/invalide/u);
  });

  it('lit les bornes et le nombre de marqueurs', () => {
    const pack = parseMarkersPack(buildPack());
    expect(pack).toBeInstanceOf(MarkersPack);
    expect(pack.getYear(1000)).toHaveLength(2);
    expect(pack.getYear(1200)).toHaveLength(1);
  });

  it('reconstruit les fiches avec coordonnées et type', () => {
    const pack = parseMarkersPack(buildPack());
    const [first] = pack.getYear(1000);
    expect(first).toMatchObject({ _id: 'a', name: 'Alpha', type: 'p', year: 1000 });
    expect(first?.coo).toEqual([2, 48]);
    expect(first?.end).toBeUndefined();

    const second = pack.getYear(1000)[1];
    expect(second).toMatchObject({ _id: 'b', name: 'Bêta', type: 'b', end: 1100 });
    expect(second?.coo2).toEqual([3, 45]);
  });

  it('laisse le type vide et la position indéfinie quand les drapeaux le disent', () => {
    const pack = parseMarkersPack(buildPack());
    const [third] = pack.getYear(1200);
    expect(third?.type).toBe('');
    expect(third?.coo).toEqual([Number.NaN, Number.NaN]);
    expect(third?.coo2).toBeUndefined();
  });

  it('borne une année hors plage sur l’année la plus proche', () => {
    const pack = parseMarkersPack(buildPack());
    expect(pack.getYear(9999)).toHaveLength(1);
    expect(pack.getYear(-5000)).toHaveLength(2);
  });

  it('renvoie un tableau vide pour une année sans bloc', () => {
    const pack = parseMarkersPack(buildPack());
    expect(pack.getYear(1100)).toEqual([]);
  });

  it('met en cache la dernière année demandée', () => {
    const pack = parseMarkersPack(buildPack());
    const first = pack.getYear(1000);
    expect(pack.getYear(1000)).toBe(first);
    expect(pack.getYear(1200)).not.toBe(first);
  });
});

describe('getReadyMarkersPack', () => {
  it('ne renvoie rien avant le premier chargement', () => {
    expect(getReadyMarkersPack()).toBeNull();
  });
});
