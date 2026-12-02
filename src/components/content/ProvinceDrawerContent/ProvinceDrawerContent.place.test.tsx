/**
 * Le bouton « Frise du lieu » est le seul point d'entrée vers la page du lieu
 * depuis le tiroir de province. Ce test verrouille son câblage : il doit
 * transmettre la province, et signaler un échec sans casser le tiroir.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { EntityMetadata, ProvinceData } from '@/api/types';

const openPlaceTimeline = vi.fn();

vi.mock('@/features/placeTimeline/openPlaceTimeline', () => ({
  openPlaceTimeline: (...args: unknown[]) => openPlaceTimeline(...args),
}));

vi.mock('@/components/library/LocalArticleReader', () => ({
  LocalArticleReader: () => <div data-testid="article-reader" />,
}));

vi.mock('@/features/library/useLibrary', () => ({
  useArticle: () => ({ data: null, isLoading: false, error: null }),
}));

const metadata: EntityMetadata = {
  ruler: { ROM: { name: 'Roman Republic', color: 'rgb(200,0,0)' } },
  culture: { latin: { name: 'Latin', color: 'rgb(0,200,0)' } },
  religion: { roman_paganism: { name: 'Roman paganism', color: 'rgb(0,0,200)', parent: 'paganism' } },
  religionGeneral: { paganism: { name: 'Paganism', color: 'rgb(90,90,90)' } },
};

const provinceData: ProvinceData = ['ROM', 'latin', 'roman_paganism', 'Rome', 1500000];

async function renderDrawer() {
  const { ProvinceDrawerContent } = await import('./ProvinceDrawerContent');
  return render(
    <ProvinceDrawerContent
      provinceId="Dauphiné"
      provinceData={provinceData}
      metadata={metadata}
    />
  );
}

describe('ProvinceDrawerContent — frise du lieu', () => {
  beforeEach(() => {
    openPlaceTimeline.mockReset();
  });

  it('ouvre la frise du lieu pour la province affichée', async () => {
    openPlaceTimeline.mockResolvedValue(true);
    await renderDrawer();

    fireEvent.click(screen.getByTestId('province-place-timeline'));

    await waitFor(() => {
      expect(openPlaceTimeline).toHaveBeenCalledWith({ province: 'Dauphiné' });
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('affiche un message quand la frise est indisponible', async () => {
    openPlaceTimeline.mockResolvedValue(false);
    await renderDrawer();

    fireEvent.click(screen.getByTestId('province-place-timeline'));

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('indisponible');
    });
  });

  it('le bouton reste accessible au clavier', async () => {
    openPlaceTimeline.mockResolvedValue(true);
    await renderDrawer();
    const button = screen.getByTestId('province-place-timeline');
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
  });
});
