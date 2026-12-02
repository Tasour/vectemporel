import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PlacePicker } from './PlacePicker';

const baseProps = {
  x: 200,
  y: 200,
  province: 'Dauphiné',
  entity: { dimension: 'ruler' as const, id: 'france', name: 'France', color: 'rgb(0,0,200)' },
  onChooseProvince: vi.fn(),
  onChooseEntity: vi.fn(),
  onOpenDrawer: vi.fn(),
  onClose: vi.fn(),
};

describe('PlacePicker', () => {
  it('nomme la province et la zone colorée', () => {
    render(<PlacePicker {...baseProps} />);
    expect(screen.getByTestId('pick-province').textContent).toContain('Dauphiné');
    expect(screen.getByTestId('pick-entity').textContent).toContain('France');
    expect(screen.getByTestId('pick-entity').textContent).toContain('Souverain');
  });

  it('ouvre la province choisie', () => {
    const onChooseProvince = vi.fn();
    render(<PlacePicker {...baseProps} onChooseProvince={onChooseProvince} />);
    fireEvent.click(screen.getByTestId('pick-province'));
    expect(onChooseProvince).toHaveBeenCalledTimes(1);
  });

  it('ouvre l’entité choisie', () => {
    const onChooseEntity = vi.fn();
    render(<PlacePicker {...baseProps} onChooseEntity={onChooseEntity} />);
    fireEvent.click(screen.getByTestId('pick-entity'));
    expect(onChooseEntity).toHaveBeenCalledTimes(1);
  });

  it('garde l’accès à la fiche détaillée', () => {
    const onOpenDrawer = vi.fn();
    render(<PlacePicker {...baseProps} onOpenDrawer={onOpenDrawer} />);
    fireEvent.click(screen.getByTestId('pick-drawer'));
    expect(onOpenDrawer).toHaveBeenCalledTimes(1);
  });

  it('se ferme avec Échap', () => {
    const onClose = vi.fn();
    render(<PlacePicker {...baseProps} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('affiche une seule cible quand aucune couleur n’est active', () => {
    render(<PlacePicker {...baseProps} entity={null} />);
    expect(screen.queryByTestId('pick-entity')).toBeNull();
    expect(screen.getByTestId('pick-province')).toBeInTheDocument();
  });
});
