/**
 * Ouverture d'un lecteur de lieu : la fenêtre s'ouvre même si Wikipédia ne
 * répond pas, et le lien se complète ensuite sans écraser une autre cible.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./wikiTarget', () => ({
  resolveProvinceTitle: vi.fn(() => Promise.resolve({ fr: 'Province test', en: null })),
  resolveEntityTarget: vi.fn(() => Promise.resolve({ fr: 'Entité test', en: null })),
}));

import { openEntityReader, openProvinceReader } from './openReaders';
import { usePlaceReaderStore } from './placeReaderStore';

describe('openProvinceReader', () => {
  beforeEach(() => {
    usePlaceReaderStore.setState({ target: null, tab: null });
  });

  it('ouvre la cible puis complète le lien', async () => {
    await openProvinceReader('Province test');
    const target = usePlaceReaderStore.getState().target as { name: string; wiki?: unknown };
    expect(target.name).toBe('Province test');
    expect(target.wiki).toEqual({ fr: 'Province test', en: null });
  });

  it('ouvre directement l’onglet demandé', async () => {
    await openProvinceReader('Province test', 'wiki');
    expect(usePlaceReaderStore.getState().tab).toBe('wiki');
  });

  it('n’écrase pas une cible ouverte entre-temps', async () => {
    const promise = openProvinceReader('Province test');
    usePlaceReaderStore.getState().open({ kind: 'province', name: 'Autre', wiki: null });
    await promise;
    expect((usePlaceReaderStore.getState().target as { name: string }).name).toBe('Autre');
  });
});

describe('openEntityReader', () => {
  beforeEach(() => {
    usePlaceReaderStore.setState({ target: null, tab: null });
  });

  it('ouvre une entité avec sa dimension', async () => {
    await openEntityReader({ name: 'Entité test', dimension: 'ruler' });
    const target = usePlaceReaderStore.getState().target as { name: string; dimension: string; wiki?: unknown };
    expect(target.name).toBe('Entité test');
    expect(target.dimension).toBe('ruler');
    expect(target.wiki).toEqual({ fr: 'Entité test', en: null });
  });

  it('transmet l’identifiant et la province quand ils existent', async () => {
    await openEntityReader({ name: 'Entité test', dimension: 'culture', id: '42', province: 'Gaule' });
    const target = usePlaceReaderStore.getState().target as { id?: string; province?: string };
    expect(target.id).toBe('42');
    expect(target.province).toBe('Gaule');
  });

  it('reste utilisable quand la résolution échoue', async () => {
    const { resolveEntityTarget } = await import('./wikiTarget');
    vi.mocked(resolveEntityTarget).mockRejectedValueOnce(new Error('offline'));
    await expect(openEntityReader({ name: 'Sans lien', dimension: 'ruler' })).resolves.toBeUndefined();
    expect((usePlaceReaderStore.getState().target as { name: string }).name).toBe('Sans lien');
  });
});
