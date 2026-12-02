/* eslint-disable @typescript-eslint/require-await -- les espions de cache
   renvoient volontairement des promesses immédiates. */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const cacheStats = vi.fn(async () => ({ articles: 3, bytes: 220_000, complete: 2 }));
const clearCache = vi.fn(async () => undefined);

vi.mock('../../../features/placeTimeline/translationCache', () => ({
  cacheStats: () => cacheStats(),
  clearCache: () => clearCache(),
  DEFAULT_CAP_BYTES: 12 * 1024 * 1024,
}));

import { TranslationSettings } from './TranslationSettings';

describe('TranslationSettings', () => {
  beforeEach(() => {
    cacheStats.mockClear();
    clearCache.mockClear();
  });

  it('affiche le nombre d’articles en français et la place utilisée', async () => {
    render(<TranslationSettings />);
    await waitFor(() => {
      expect(screen.getByTestId('translation-stats').textContent).toContain('2 articles');
    });
    expect(screen.getByTestId('translation-stats').textContent).toContain('215 Ko');
  });

  it('vide le cache puis rafraîchit les chiffres', async () => {
    render(<TranslationSettings />);
    await waitFor(() => { expect(cacheStats).toHaveBeenCalled(); });
    fireEvent.click(screen.getByTestId('translation-clear'));
    await waitFor(() => { expect(clearCache).toHaveBeenCalledTimes(1); });
    expect(cacheStats.mock.calls.length).toBeGreaterThan(1);
  });

  it('mentionne la provenance des traductions', () => {
    render(<TranslationSettings />);
    expect(screen.getByTestId('translation-settings').textContent).toContain('Google Translate');
  });
});
