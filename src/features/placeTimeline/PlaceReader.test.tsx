import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PlaceReader } from './PlaceReader';
import { usePlaceReaderStore } from './placeReaderStore';
import type { PlacePayload } from './placeModel';

const buildPlacePayloadFor = vi.fn();

vi.mock('./openPlaceTimeline', () => ({
  buildPlacePayloadFor: (...args: unknown[]) => buildPlacePayloadFor(...args),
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

describe('PlaceReader', () => {
  beforeEach(() => {
    buildPlacePayloadFor.mockReset();
    buildPlacePayloadFor.mockResolvedValue(null);
    act(() => { usePlaceReaderStore.setState({ target: null }); });
  });

  it('ne rend rien sans cible', () => {
    render(<PlaceReader />);
    expect(screen.queryByTestId('place-reader')).toBeNull();
  });

  it('ouvre la frise d’une province dans une iframe', async () => {
    buildPlacePayloadFor.mockResolvedValue(payload);
    render(<PlaceReader />);
    act(() => { usePlaceReaderStore.getState().open({ kind: 'province', name: 'Dauphiné', wiki: null }); });

    await waitFor(() => {
      expect(screen.getByTestId('place-reader')).toBeInTheDocument();
    });
    const frame = screen.getByTitle<HTMLIFrameElement>(/Frise — Dauphiné/);
    expect(frame.src).toContain('lieu/index.html');
    expect(frame.getAttribute('sandbox')).toContain('allow-scripts');
    expect(buildPlacePayloadFor).toHaveBeenCalledWith({ province: 'Dauphiné', year: 1000 });
  });

  it('affiche l’article Wikipédia d’une entité', () => {
    render(<PlaceReader />);
    act(() => {
      usePlaceReaderStore.getState().open({
        kind: 'entity',
        name: 'Catholicisme',
        dimension: 'religion',
        wiki: { lang: 'fr', title: 'Catholicisme', url: 'https://fr.wikipedia.org/wiki/Catholicisme', source: 'metadata' },
      });
    });

    const frame = screen.getByTitle<HTMLIFrameElement>(/Wikipédia — Catholicisme/);
    expect(frame.src).toBe('https://fr.wikipedia.org/wiki/Catholicisme');
    expect(screen.getByTestId('place-reader-original')).toHaveAttribute('href', 'https://fr.wikipedia.org/wiki/Catholicisme');
  });

  it('signale une entité non résolue sans ouvrir d’iframe', () => {
    render(<PlaceReader />);
    act(() => {
      usePlaceReaderStore.getState().open({ kind: 'entity', name: 'Nizhe-Kolymsk', dimension: 'ruler', wiki: null });
    });
    expect(screen.getByRole('status').textContent).toContain('non résolue');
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
