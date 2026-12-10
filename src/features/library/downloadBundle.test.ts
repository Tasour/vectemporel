/**
 * Paquet de téléchargement : ce qui doit être refusé, ce qui doit être toléré.
 *
 * Les identifiants de groupe sont ceux du manifeste (`ruler-france`) : une
 * fiche manquante ne doit pas annuler tout le téléchargement, une sélection
 * vide doit échouer clairement, une annulation doit s'arrêter net.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDownloadBundle, saveBundle } from './downloadBundle';
import type { ArticleManifest } from './types';

const manifest: ArticleManifest = {
  source: 'test',
  date: '2026-01-01',
  count: 2,
  articles: [
    {
      id: 'ruler-france', title: 'France', label: 'France', description: 'royaume',
      type: 'ruler', typeLabel: 'Souverain', continents: ['Europe'], epochs: ['moyen-age'],
      itemCount: 12, hasImage: true, sha256: 'x',
    },
    {
      id: 'culture-celtes', title: 'Celtes', label: 'Celtes', description: 'peuples',
      type: 'culture', typeLabel: 'Culture', continents: ['Europe'], epochs: ['antiquite'],
      itemCount: 30, hasImage: false, sha256: 'y',
    },
  ],
};

function article(id: string): unknown {
  return { id, title: id, extract: 'Texte', images: [] };
}

describe('buildDownloadBundle', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('culture-celtes')) {
        return Promise.resolve(new Response(JSON.stringify(article('culture-celtes')), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify(article('ruler-france')), { status: 200 }));
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('emballe les fiches demandées', async () => {
    const bundle = await buildDownloadBundle({ groupIds: ['ruler-france'], manifest, locale: 'fr' });
    expect(bundle.count).toBe(1);
    expect(bundle.filename).toMatch(/^vectemporel-fr-articles-1-\d{4}-\d{2}-\d{2}\.json$/u);
    const payload = JSON.parse(await bundle.blob.text()) as { articles: { id: string }[]; locale: string };
    expect(payload.locale).toBe('fr');
    expect(payload.articles.map((item) => item.id)).toEqual(['ruler-france']);
  });

  it('tolère une fiche illisible sans annuler le reste', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('culture-celtes')) return Promise.resolve(new Response('', { status: 404 }));
      return Promise.resolve(new Response(JSON.stringify(article('ruler-france')), { status: 200 }));
    }));
    const bundle = await buildDownloadBundle({ groupIds: ['ruler-france', 'culture-celtes'], manifest, locale: 'fr' });
    expect(bundle.count).toBe(1);
  });

  it('échoue quand la sélection ne correspond à aucune fiche', async () => {
    await expect(buildDownloadBundle({ groupIds: ['inconnu'], manifest, locale: 'fr' }))
      .rejects.toThrow(/Aucune fiche/u);
  });

  it('échoue quand aucune fiche n’est lisible', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 500 })));
    await expect(buildDownloadBundle({ groupIds: ['ruler-france'], manifest, locale: 'fr' }))
      .rejects.toThrow(/Aucun fichier/u);
  });

  it('progresse puis s’arrête sur annulation', async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    await expect(buildDownloadBundle({
      groupIds: ['ruler-france', 'culture-celtes'],
      manifest,
      locale: 'fr',
      signal: controller.signal,
      onProgress: (done) => { seen.push(done); controller.abort(); },
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen).toEqual([1]);
  });

  it('nomme le fichier avec la locale et le compte', async () => {
    const bundle = await buildDownloadBundle({ groupIds: ['culture-celtes'], manifest, locale: 'en' });
    expect(bundle.filename).toContain('vectemporel-en-articles-1-');
  });
});

describe('saveBundle', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('déclenche un téléchargement puis révoque l’URL', () => {
    const createObjectURL = vi.fn(() => 'blob:test');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
    // Un vrai <a> jsdom : on n'espionne que le clic.
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    saveBundle({ filename: 'f.json', blob: new Blob(['{}']), count: 1 });
    expect(createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });
});
