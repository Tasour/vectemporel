import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PlaceReader } from './PlaceReader';
import { usePlaceReaderStore } from './placeReaderStore';
import type { PlacePayload } from './placeModel';

const buildPlacePayloadFor = vi.fn();
const getProvinceResearch = vi.fn();
const getEntityResearch = vi.fn();
const resolveEntityTarget = vi.fn();
const resolveProvinceTitle = vi.fn();

vi.mock('./openPlaceTimeline', () => ({
  buildPlacePayloadFor: (...args: unknown[]) => buildPlacePayloadFor(...args),
}));

const loadResearchManifest = vi.fn();

const getProvinceVerdict = vi.fn();
const getEntityVerdict = vi.fn();

vi.mock('./researchPack', () => ({
  getProvinceResearch: (...args: unknown[]) => getProvinceResearch(...args),
  getEntityResearch: (...args: unknown[]) => getEntityResearch(...args),
  getProvinceVerdict: (...args: unknown[]) => getProvinceVerdict(...args),
  getEntityVerdict: (...args: unknown[]) => getEntityVerdict(...args),
  loadResearchManifest: (...args: unknown[]) => loadResearchManifest(...args),
}));

vi.mock('./liveArticle', () => ({
  // Le repli « article récupéré à la volée » a son propre test ; ici on vérifie
  // le dernier recours (cadre Wikipédia).
  fetchLiveArticle: () => Promise.resolve(null),
}));

vi.mock('./wikiTarget', () => ({
  resolveEntityTarget: (...args: unknown[]) => resolveEntityTarget(...args),
  resolveProvinceTitle: (...args: unknown[]) => resolveProvinceTitle(...args),
}));

const payload: PlacePayload = {
  geo: { lat: 45.1885, lon: 5.7245, province: 'Dauphiné', place: 'Dauphiné', capital: 'Vienne', year: 1000, population: 6657 },
  eras: [],
  lanes: [],
  segs: [],
  miles: [],
  deps: [],
  provenance: [],
  generatedAt: '2026-12-02T00:00:00.000Z',
};

const provinceResearch = {
  status: 'ok' as const,
  name: 'Dauphiné',
  wiki: { title: 'Dauphiné', url: 'https://fr.wikipedia.org/wiki/Dauphin%C3%A9', license: 'CC BY-SA 4.0' },
  intro: 'Le Dauphiné est une région historique.',
  sections: [{ h: 'Histoire', paras: ['Le Dauphiné est rattaché à la France en 1349.'] }],
  events: [{ year: 1349, title: 'Dauphiné — date', qid: 'Q1', url: 'https://www.wikidata.org/wiki/Q1' }],
};

describe('PlaceReader', () => {
  beforeEach(() => {
    buildPlacePayloadFor.mockReset();
    buildPlacePayloadFor.mockResolvedValue(payload);
    getProvinceResearch.mockReset();
    getProvinceResearch.mockResolvedValue(null);
    getEntityResearch.mockReset();
    getEntityResearch.mockResolvedValue(null);
    resolveEntityTarget.mockReset();
    resolveEntityTarget.mockResolvedValue(null);
    resolveProvinceTitle.mockReset();
    resolveProvinceTitle.mockResolvedValue(null);
    loadResearchManifest.mockReset();
    loadResearchManifest.mockResolvedValue({ version: 1, builtAt: '2026-12-02T00:00:00.000Z', counts: { provinces: 1, entities: 1, provincesResolved: 1, entitiesResolved: 1 } });
    act(() => { usePlaceReaderStore.setState({ target: null }); });
  });

  it('ne rend rien sans cible', () => {
    render(<PlaceReader />);
    expect(screen.queryByTestId('place-reader')).toBeNull();
  });

  it('ouvre la frise d’une province dans une iframe, avec deux onglets', async () => {
    render(<PlaceReader />);
    act(() => { usePlaceReaderStore.getState().open({ kind: 'province', name: 'Dauphiné', wiki: null }); });

    await waitFor(() => {
      expect(screen.getByTestId('place-reader')).toBeInTheDocument();
    });
    expect(screen.getByTestId('reader-tab-frise')).toHaveAttribute('aria-selected', 'true');
    const frame = screen.getByTitle<HTMLIFrameElement>(/Frise — Dauphiné/);
    expect(frame.src).toContain('lieu/index.html');
    expect(frame.getAttribute('sandbox')).toContain('allow-scripts');
    expect(buildPlacePayloadFor).toHaveBeenCalledWith({ province: 'Dauphiné', year: 1000 });
  });

  it('affiche la prose du corpus dans l’onglet Wikipédia', async () => {
    getProvinceResearch.mockResolvedValue(provinceResearch);
    render(<PlaceReader />);
    act(() => { usePlaceReaderStore.getState().open({ kind: 'province', name: 'Dauphiné', wiki: null }); });

    fireEvent.click(screen.getByTestId('reader-tab-wiki'));

    await waitFor(() => {
      expect(screen.getByTestId('research-article')).toBeInTheDocument();
    });
    expect(screen.getByText(/région historique/)).toBeInTheDocument();
    expect(screen.getByText('Histoire')).toBeInTheDocument();
    expect(screen.getByText(/rattaché à la France en 1349/)).toBeInTheDocument();
    expect(screen.getByText('1349')).toBeInTheDocument();
  });

  it('encadre Wikipédia quand le corpus n’a pas l’article', async () => {
    getProvinceVerdict.mockResolvedValue('unknown');
    resolveProvinceTitle.mockResolvedValue({
      lang: 'fr',
      title: 'Dauphiné',
      url: 'https://fr.wikipedia.org/wiki/Dauphin%C3%A9',
      source: 'exact',
    });
    render(<PlaceReader />);
    act(() => { usePlaceReaderStore.getState().open({ kind: 'province', name: 'Dauphiné', wiki: null }); });
    fireEvent.click(screen.getByTestId('reader-tab-wiki'));

    await waitFor(() => {
      expect(screen.getByText(/non présent dans le corpus/)).toBeInTheDocument();
    });
    expect(screen.getByTitle<HTMLIFrameElement>(/Wikipédia — Dauphiné/).src).toContain('fr.wikipedia.org');
  });

  it('affiche un article d’entité demandé par la frise', async () => {
    getEntityResearch.mockResolvedValue({
      status: 'ok',
      kind: 'ruler',
      id: 'france',
      name: 'France',
      label: 'Royaume de France',
      intro: 'Le royaume de France est une monarchie.',
      sections: [],
    });
    render(<PlaceReader />);
    act(() => { usePlaceReaderStore.getState().open({ kind: 'province', name: 'Dauphiné', wiki: null }); });

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'vectemporel:open-entity', name: 'France', dimension: 'ruler', id: 'france', wiki: 'France' },
      }));
    });

    await waitFor(() => {
      expect(screen.getByText(/royaume de France est une monarchie/)).toBeInTheDocument();
    });
    expect(screen.getByTestId('reader-tab-wiki')).toHaveAttribute('aria-selected', 'true');
    expect(getEntityResearch).toHaveBeenCalledWith('ruler', 'france', expect.any(String));
  });

  it('charge le corpus quand la cible est une entité avec identifiant', async () => {
    getEntityResearch.mockResolvedValue({
      status: 'ok',
      kind: 'ruler',
      id: 'france',
      name: 'France',
      label: 'Royaume de France',
      intro: 'Monarchie capétienne.',
      sections: [],
    });
    render(<PlaceReader />);
    act(() => {
      usePlaceReaderStore.getState().open({
        kind: 'entity',
        name: 'France',
        dimension: 'ruler',
        id: 'france',
        wiki: null,
      });
    });
    await waitFor(() => {
      expect(screen.getByText(/Monarchie capétienne/)).toBeInTheDocument();
    });
    expect(getEntityResearch).toHaveBeenCalledWith('ruler', 'france', expect.any(String));
    expect(window.location.search).toContain('readerId=france');
  });

  it('signale une entité introuvable sans casser le lecteur', async () => {
    getEntityVerdict.mockResolvedValue('unknown');
    render(<PlaceReader />);
    act(() => {
      usePlaceReaderStore.getState().open({ kind: 'entity', name: 'Nizhe-Kolymsk', dimension: 'ruler', wiki: null });
    });
    await waitFor(() => {
      expect(screen.getByTestId('reader-verdict').textContent).toContain('Aucune page Wikipédia');
    });
  });

  it('se ferme avec Échap et libère l’URL', () => {
    render(<PlaceReader />);
    act(() => {
      usePlaceReaderStore.getState().open({ kind: 'province', name: 'Dauphiné', wiki: null });
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(usePlaceReaderStore.getState().target).toBeNull();
    expect(window.location.search).not.toContain('reader=');
  });

  it('attribue le texte sous CC BY-SA', () => {
    render(<PlaceReader />);
    act(() => {
      usePlaceReaderStore.getState().open({ kind: 'province', name: 'Dauphiné', wiki: null });
    });
    expect(screen.getByText(/CC BY-SA 4.0/)).toBeInTheDocument();
  });
});
