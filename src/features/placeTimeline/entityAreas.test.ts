/**
 * Aires des entités : chargement unique, absence tolérée, sélection insensible
 * aux clés manquantes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickAreaSeries } from './entityAreas';

const payload = { v: 1, e: { 'politique:1': [[1000, 10], [1200, 20]], 'culture:2': [[1100, 5]] } };

function jsonResponse(body: unknown, ok = true): Response {
  return new Response(JSON.stringify(body), { status: ok ? 200 : 500, headers: { 'content-type': 'application/json' } });
}

describe('ensureEntityAreas', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('charge le fichier une seule fois', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new TextEncoder().encode(JSON.stringify(payload))));
    vi.stubGlobal('fetch', fetchMock);
    const module = await import('./entityAreas');
    module.resetEntityAreasCache();

    const first = await module.ensureEntityAreas();
    const second = await module.ensureEntityAreas();
    expect(first).toEqual(payload);
    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('renvoie null quand le fichier manque', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })));
    const module = await import('./entityAreas');
    module.resetEntityAreasCache();
    await expect(module.ensureEntityAreas()).resolves.toBeNull();
  });

  it('renvoie null quand le fichier est vide', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ v: 1, e: {} })));
    const module = await import('./entityAreas');
    module.resetEntityAreasCache();
    await expect(module.ensureEntityAreas()).resolves.toBeNull();
  });

  it('renvoie null quand le réseau échoue', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const module = await import('./entityAreas');
    module.resetEntityAreasCache();
    await expect(module.ensureEntityAreas()).resolves.toBeNull();
  });
});

describe('pickAreaSeries', () => {
  it('renvoie un objet vide avant tout chargement', () => {
    expect(pickAreaSeries(['politique:1'])).toEqual({});
  });
});
