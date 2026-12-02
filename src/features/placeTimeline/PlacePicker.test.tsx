import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PlacePicker } from './PlacePicker';

const baseProps = {
  x: 200,
  y: 200,
  province: 'Dauphiné',
  entity: { dimension: 'ruler' as const, id: 'france', name: 'France', color: 'rgb(0,0,200)' },
  actions: { article: true, timeline: true },
  onOpenArticle: vi.fn(),
  onOpenTimeline: vi.fn(),
  onChooseEntity: vi.fn(),
  onOpenDrawer: vi.fn(),
  onClose: vi.fn(),
};

describe('PlacePicker', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it('propose Article et Frise pour la province, et l’entité active', () => {
    render(<PlacePicker {...baseProps} />);
    expect(screen.getByTestId('pick-article').textContent).toContain('Dauphiné');
    expect(screen.getByTestId('pick-timeline').textContent).toContain('Dauphiné');
    expect(screen.getByTestId('pick-entity').textContent).toContain('France');
    expect(screen.getByTestId('pick-entity').textContent).toContain('Souverain');
  });

  it('n’affiche pas une action sans cible', () => {
    render(<PlacePicker {...baseProps} actions={{ article: false, timeline: true }} />);
    expect(screen.queryByTestId('pick-article')).toBeNull();
    expect(screen.getByTestId('pick-timeline')).toBeInTheDocument();
  });

  it('n’affiche plus rien quand la province n’a ni article ni frise', () => {
    render(<PlacePicker {...baseProps} actions={{ article: false, timeline: false }} entity={null} />);
    expect(screen.queryByTestId('pick-article')).toBeNull();
    expect(screen.queryByTestId('pick-timeline')).toBeNull();
    expect(screen.queryByTestId('pick-entity')).toBeNull();
    expect(screen.getByTestId('pick-drawer')).toBeInTheDocument();
  });

  it('ouvre l’article quand on touche cette ligne', () => {
    const onOpenArticle = vi.fn();
    render(<PlacePicker {...baseProps} onOpenArticle={onOpenArticle} />);
    fireEvent.click(screen.getByTestId('pick-article'));
    expect(onOpenArticle).toHaveBeenCalledTimes(1);
  });

  it('ouvre la frise quand on touche cette ligne', () => {
    const onOpenTimeline = vi.fn();
    render(<PlacePicker {...baseProps} onOpenTimeline={onOpenTimeline} />);
    fireEvent.click(screen.getByTestId('pick-timeline'));
    expect(onOpenTimeline).toHaveBeenCalledTimes(1);
  });

  it('montre l’ouverture en cours et désactive les autres lignes', () => {
    render(<PlacePicker {...baseProps} actions={{ article: true, timeline: true }} />);
    fireEvent.click(screen.getByTestId('pick-article'));
    expect(screen.getByTestId('pick-article').textContent).toContain('Ouverture');
    expect(screen.getByTestId('pick-timeline')).toBeDisabled();
  });

  it('garde l’accès à la fiche détaillée', () => {
    const onOpenDrawer = vi.fn();
    render(<PlacePicker {...baseProps} onOpenDrawer={onOpenDrawer} />);
    fireEvent.click(screen.getByTestId('pick-drawer'));
    expect(onOpenDrawer).toHaveBeenCalledTimes(1);
  });

  it('se ferme avec Échap et avec la croix', () => {
    const onClose = vi.fn();
    render(<PlacePicker {...baseProps} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('pick-close'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('mémorise la dernière action choisie', () => {
    render(<PlacePicker {...baseProps} />);
    fireEvent.click(screen.getByTestId('pick-article'));
    expect(window.localStorage.getItem('vectemporel.picker.last')).toBe('article');
  });

  it('affiche une seule cible quand aucune couleur n’est active', () => {
    render(<PlacePicker {...baseProps} entity={null} />);
    expect(screen.queryByTestId('pick-entity')).toBeNull();
    expect(screen.getByTestId('pick-article')).toBeInTheDocument();
  });
});
