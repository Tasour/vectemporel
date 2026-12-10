/**
 * Barrel de l'API : tout ce que l'application consomme doit être exporté.
 *
 * Un export manquant ne se voit qu'au premier écran qui l'utilise ; ici, il
 * échoue au test. Les constantes d'endpoints sont vérifiées sur leur forme,
 * parce qu'une URL mal composée casse une fonctionnalité entière.
 */
import { describe, expect, it } from 'vitest';
import * as api from './index';

describe('barrel de l’api', () => {
  it('expose le client et son instance axios', () => {
    expect(api.apiClient).toBeDefined();
    expect(api.axiosInstance).toBeDefined();
    expect(typeof api.TOKEN_STORAGE_KEY).toBe('string');
  });

  it('expose les groupes d’endpoints', () => {
    for (const name of ['ENDPOINTS', 'AUTH', 'USERS', 'AREAS', 'MARKERS', 'METADATA', 'HEALTH', 'VERSION']) {
      expect(name in api, `groupe manquant : ${name}`).toBe(true);
    }
  });

  it('compose des chemins absolus et cohérents', () => {
    const flat = (value: unknown): string[] => {
      if (typeof value === 'string') return [value];
      if (value && typeof value === 'object') return Object.values(value).flatMap(flat);
      return [];
    };
    const paths = flat(api.ENDPOINTS);
    expect(paths.length).toBeGreaterThan(4);
    for (const path of paths) {
      expect(path.startsWith('/'), `chemin sans slash : ${path}`).toBe(true);
      expect(path).not.toContain(':undefined');
      expect(path).not.toContain('//');
    }
  });
});
