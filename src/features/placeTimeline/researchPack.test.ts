import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearResearchCache, loadResearchManifest, slugifyName } from './researchPack';

describe('researchPack — manifeste', () => {
  afterEach(async () => {
    vi.unstubAllGlobals();
    await clearResearchCache();
  });

  it('relit le manifeste après un premier échec', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        version: 1,
        builtAt: '2026-12-02T00:00:00.000Z',
        counts: { provinces: 2, entities: 1, provincesResolved: 2, entitiesResolved: 1 },
        index: { provinces: { Aachen: 'aachen' }, entities: {} },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await loadResearchManifest()).toBeNull();
    const retry = await loadResearchManifest();
    expect(retry?.counts.provinces).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('garde le manifeste une fois obtenu', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      version: 1,
      counts: { provinces: 1, entities: 0, provincesResolved: 1, entitiesResolved: 0 },
      index: { provinces: { Aachen: 'aachen' }, entities: {} },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    await loadResearchManifest();
    await loadResearchManifest();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('slugifyName', () => {
  it('suit la même règle que le script de génération', () => {
    expect(slugifyName('Aix-la-Chapelle')).toBe('aix-la-chapelle');
    expect(slugifyName('Abd Al-Qays')).toBe('abd-al-qays');
    expect(slugifyName('Österbotten')).toBe('osterbotten');
  });
});
