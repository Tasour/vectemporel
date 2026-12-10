/**
 * Accès aux fichiers locaux du catalogue : jamais de plantage silencieux.
 *
 * Le cas qui compte : un fichier absent doit produire une `LibraryError` claire,
 * pas un `undefined` qui casse plus loin. On teste aussi le garde-fou
 * d'identifiant, puisqu'il compose des chemins de fichier.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryError, groupIdForEntity, loadArticle, loadCatalog, loadManifest } from './libraryApi';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const catalog = {
  meta: { source: 'test', version: '1', count: 0, sha256: 'x' },
  continents: [],
  epochs: [],
  groups: [],
};

describe('loadCatalog', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('charge un catalogue valide', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(catalog)));
    await expect(loadCatalog()).resolves.toEqual(catalog);
  });

  it('refuse un fichier qui n’est pas un catalogue', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ groups: 'non' })));
    await expect(loadCatalog()).rejects.toBeInstanceOf(LibraryError);
  });

  it('signale un fichier absent', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({}, 404)));
    await expect(loadCatalog()).rejects.toThrow(/introuvable/u);
  });

  it('signale un JSON illisible', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{oops', { status: 200 })));
    await expect(loadCatalog()).rejects.toThrow(/illisible/u);
  });

  it('signale un réseau coupé', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(loadCatalog()).rejects.toThrow(/inaccessible/u);
  });

  it('laisse remonter une annulation', async () => {
    const controller = new AbortController();
    const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' });
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => {
      controller.abort();
      return Promise.reject(aborted);
    }));
    await expect(loadCatalog(controller.signal)).rejects.toBe(aborted);
  });
});

describe('loadManifest et loadArticle', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refuse un identifiant dangereux', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadArticle('../../etc/passwd')).rejects.toBeInstanceOf(LibraryError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('charge un article par identifiant valide', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ id: 'a', title: 'T', extract: 'texte' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadArticle('a')).resolves.toMatchObject({ id: 'a' });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('a');
  });

  it('charge un manifeste', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ articles: [], count: 0 })));
    await expect(loadManifest()).resolves.toMatchObject({ articles: [] });
  });
});

describe('groupIdForEntity', () => {
  it('compose la clé du groupe avec un tiret', () => {
    expect(groupIdForEntity('ruler', 'france')).toBe('ruler-france');
    expect(groupIdForEntity('culture', 'celtes')).toBe('culture-celtes');
    expect(groupIdForEntity('religion', 'christianisme')).toBe('religion-christianisme');
  });
});
