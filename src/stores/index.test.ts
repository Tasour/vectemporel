/**
 * Barrels et constantes de version : ce qui casse silencieusement.
 *
 * Un export oublié dans un barrel ne se voit qu'à l'exécution ; une version de
 * pack mal formée fait servir un cache périmé. Ces tests sont courts et
 * suffisent à attraper les deux.
 */
import { describe, expect, it } from 'vitest';
import * as stores from './index';
import * as api from '@/api';
import { ATLAS_PACK_VERSION } from '@/features/atlasPack/packVersion';
import { MARKERS_PACK_VERSION } from '@/features/atlasPack/markersPackVersion';

describe('barrel des stores', () => {
  it('expose chaque store attendu', () => {
    for (const name of [
      'useAuthStore',
      'useUIStore',
      'useMapStore',
      'useTimelineStore',
      'useLoadingStore',
      'useNavigationStore',
    ]) {
      expect(name in stores, `export manquant : ${name}`).toBe(true);
    }
  });

  it('expose les helpers d’authentification', () => {
    expect(typeof stores.decodeJWT).toBe('function');
    expect(typeof stores.isTokenExpired).toBe('function');
    expect(typeof stores.TOKEN_STORAGE_KEY).toBe('string');
  });
});

describe('barrel de l’api', () => {
  it('expose le client et les endpoints', () => {
    expect(Object.keys(api).length).toBeGreaterThan(2);
    expect('apiClient' in api || 'client' in api || 'createClient' in api).toBe(true);
  });
});

describe('versions de pack', () => {
  it('sont des empreintes hexadécimales', () => {
    for (const version of [ATLAS_PACK_VERSION, MARKERS_PACK_VERSION]) {
      expect(version).toMatch(/^[0-9a-f]{6,}$/u);
    }
  });
});
