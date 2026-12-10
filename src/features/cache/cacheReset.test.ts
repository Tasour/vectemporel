/**
 * Reset de cache au changement de version.
 *
 * Le cas qui compte : un nouvel identifiant de build doit vider les données
 * périmées **et** annuler la requête de carte en vol, sinon la carte reste vide
 * au premier chargement.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/config/buildVersion', () => ({ BUILD_VERSION: 'build-test' }));

import { COLLECTIONS_STORAGE_KEY, useCollectionsStore } from '@/stores/collectionsStore';
import { DOWNLOAD_STORAGE_KEY, useDownloadStore } from '@/stores/downloadStore';
import { UI_STORAGE_KEY } from '@/stores/uiStore';
import { useMapStore } from '@/stores/mapStore';
import { resetStaleCache } from './cacheReset';

const BUILD_KEY = 'vectemporel_build_id';

describe('resetStaleCache', () => {
  beforeEach(() => {
    localStorage.clear();
    useCollectionsStore.setState({ entries: [] });
    useDownloadStore.setState({ selected: [] });
    useMapStore.setState({ areaDataCache: new Map(), currentAreaData: null, isLoadingAreaData: false });
  });

  it('fait le ménage au premier démarrage', () => {
    localStorage.setItem(UI_STORAGE_KEY, '{}');
    localStorage.setItem(COLLECTIONS_STORAGE_KEY, '[]');
    localStorage.setItem(DOWNLOAD_STORAGE_KEY, '[]');

    expect(resetStaleCache()).toBe(true);

    // Les stores persistés réécrivent leur état par défaut : ce qui compte est
    // que l'ancien contenu ait disparu, pas que la clé soit absente.
    const ui = localStorage.getItem(UI_STORAGE_KEY);
    expect(ui === null || ui.includes('"theme"')).toBe(true);
    expect(localStorage.getItem(COLLECTIONS_STORAGE_KEY)).toBe('{"state":{"entries":[]},"version":1}');
    expect(localStorage.getItem(DOWNLOAD_STORAGE_KEY)).toBe('{"state":{"selected":[]},"version":1}');
    expect(localStorage.getItem(BUILD_KEY)).toBe('build-test');
  });

  it('ne fait rien quand la version est déjà la bonne', () => {
    localStorage.setItem(BUILD_KEY, 'build-test');
    expect(resetStaleCache()).toBe(false);
  });

  it('vide les états mémoire et annule la requête de carte', () => {
    const cancel = vi.fn();
    useMapStore.setState({ cancelAreaDataRequest: cancel });
    useCollectionsStore.getState().add({
      key: 'article:a',
      id: 'a',
      kind: 'article',
      title: 't',
      subtitle: 's',
      continent: 'Europe',
      epoch: 'e',
      addedAt: '2026-01-01T00:00:00.000Z',
    });
    useDownloadStore.getState().selectMany(['g:a']);
    useMapStore.setState({ areaDataCache: new Map([[1, {} as never]]), isLoadingAreaData: true });

    expect(resetStaleCache()).toBe(true);

    expect(useCollectionsStore.getState().entries).toEqual([]);
    expect(useDownloadStore.getState().selected).toEqual([]);
    expect(useMapStore.getState().areaDataCache.size).toBe(0);
    expect(useMapStore.getState().isLoadingAreaData).toBe(false);
    expect(cancel).toHaveBeenCalled();
  });

  it('survit à un stockage indisponible', () => {
    const broken = {
      getItem: () => { throw new Error('quota'); },
      setItem: () => { throw new Error('quota'); },
      removeItem: () => { throw new Error('quota'); },
      clear: () => undefined,
      key: () => null,
      length: 0,
    } as unknown as Storage;
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { value: broken, configurable: true });

    try {
      expect(() => resetStaleCache()).not.toThrow();
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });
});
