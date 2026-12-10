/**
 * Sélection de téléchargement : bascule, ajout en masse, retrait, remise à zéro.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useDownloadStore } from './downloadStore';

describe('useDownloadStore', () => {
  beforeEach(() => {
    useDownloadStore.setState({ selected: [] });
  });

  it('ajoute une clé absente', () => {
    useDownloadStore.getState().toggle('g:europe');
    expect(useDownloadStore.getState().selected).toEqual(['g:europe']);
  });

  it('retire une clé présente', () => {
    useDownloadStore.getState().toggle('g:europe');
    useDownloadStore.getState().toggle('g:europe');
    expect(useDownloadStore.getState().selected).toEqual([]);
  });

  it('ajoute plusieurs clés en conservant l’ordre', () => {
    useDownloadStore.getState().selectMany(['g:a', 'i:a:x']);
    useDownloadStore.getState().selectMany(['i:a:y']);
    expect(useDownloadStore.getState().selected).toEqual(['g:a', 'i:a:x', 'i:a:y']);
  });

  it('écarte les clés invalides et les doublons', () => {
    useDownloadStore.getState().selectMany(['g:a', 'g:a', 'nope', '', 42] as unknown as Parameters<ReturnType<typeof useDownloadStore.getState>['selectMany']>[0]);
    expect(useDownloadStore.getState().selected).toEqual(['g:a']);
  });

  it('retire un lot d’un coup', () => {
    useDownloadStore.getState().selectMany(['g:a', 'g:b', 'g:c']);
    useDownloadStore.getState().removeMany(['g:a', 'g:c']);
    expect(useDownloadStore.getState().selected).toEqual(['g:b']);
  });

  it('vide la sélection', () => {
    useDownloadStore.getState().selectMany(['g:a']);
    useDownloadStore.getState().clear();
    expect(useDownloadStore.getState().selected).toEqual([]);
  });
});
