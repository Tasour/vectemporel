import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { PlaceHover, type HoverTarget } from './PlaceHover';
import type { LegendRow } from './placeTargets';

const rows: LegendRow[] = [
  { dimension: 'ruler', label: 'Souverain', name: 'Royaume de France', color: 'rgb(0,0,200)', entityId: 'france' },
  { dimension: 'culture', label: 'Culture', name: 'Arpitan', color: 'rgb(0,200,0)', entityId: 'arpitan' },
];

function target(overrides: Partial<HoverTarget> = {}): HoverTarget {
  return {
    key: 'province:Dauphiné',
    province: 'Dauphiné',
    title: 'Dauphiné',
    kind: 'province',
    population: 38000,
    rows,
    actions: { article: true, timeline: true },
    x: 200,
    y: 200,
    ...overrides,
  };
}

const props = {
  onOpenArticle: vi.fn(),
  onOpenTimeline: vi.fn(),
  onOpenEntity: vi.fn(),
  onOpenDrawer: vi.fn(),
};

describe('PlaceHover', () => {
  it('n’apparaît qu’après un court délai de survol', () => {
    vi.useFakeTimers();
    render(<PlaceHover target={target()} {...props} />);
    expect(screen.queryByTestId('place-hover')).toBeNull();
    act(() => { vi.advanceTimersByTime(150); });
    expect(screen.getByTestId('place-hover')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('montre la légende et les deux actions quand tout existe', () => {
    vi.useFakeTimers();
    render(<PlaceHover target={target()} {...props} />);
    act(() => { vi.advanceTimersByTime(150); });
    expect(screen.getByTestId('place-hover').textContent).toContain('Royaume de France');
    expect(screen.getByTestId('place-hover').textContent).toContain('Arpitan');
    expect(screen.getByTestId('hover-article')).toBeInTheDocument();
    expect(screen.getByTestId('hover-timeline')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('masque une action sans cible', () => {
    vi.useFakeTimers();
    render(<PlaceHover target={target({ actions: { article: false, timeline: true } })} {...props} />);
    act(() => { vi.advanceTimersByTime(150); });
    expect(screen.queryByTestId('hover-article')).toBeNull();
    expect(screen.getByTestId('hover-timeline')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('ouvre l’article de l’entité au clic sur une ligne de légende', () => {
    vi.useFakeTimers();
    const onOpenEntity = vi.fn();
    render(<PlaceHover target={target()} {...props} onOpenEntity={onOpenEntity} />);
    act(() => { vi.advanceTimersByTime(150); });
    const rowButton = screen.getByTitle('Ouvrir l’article de Arpitan');
    fireEvent.click(rowButton);
    expect(onOpenEntity).toHaveBeenCalledTimes(1);
    expect(onOpenEntity.mock.calls[0]?.[1]).toMatchObject({ dimension: 'culture', name: 'Arpitan' });
    vi.useRealTimers();
  });

  it('reste affichée quand le pointeur entre dans la carte', () => {
    vi.useFakeTimers();
    const { rerender } = render(<PlaceHover target={target()} {...props} />);
    act(() => { vi.advanceTimersByTime(150); });
    const card = screen.getByTestId('place-hover');
    fireEvent.pointerEnter(card);
    // Le survol quitte la province : la carte épinglée doit rester.
    rerender(<PlaceHover target={null} {...props} />);
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.getByTestId('place-hover')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('s’affiche immédiatement quand un tap l’épingle, et se ferme', () => {
    const onDismiss = vi.fn();
    const { rerender } = render(
      <PlaceHover target={null} pinnedTarget={target()} {...props} onDismiss={onDismiss} />,
    );
    expect(screen.getByTestId('place-hover')).toBeInTheDocument();
    expect(screen.getByTestId('hover-article')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('hover-close'));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    rerender(<PlaceHover target={null} pinnedTarget={null} {...props} onDismiss={onDismiss} />);
    expect(screen.queryByTestId('place-hover')).toBeNull();
  });

  it('n’envoie pas ses clics à la carte en dessous', () => {
    vi.useFakeTimers();
    const parentClick = vi.fn();
    render(
      <div onClick={parentClick}>
        <PlaceHover target={target()} {...props} onDismiss={vi.fn()} />
      </div>,
    );
    act(() => { vi.advanceTimersByTime(150); });
    const close = screen.getByTestId('hover-close');
    fireEvent.mouseDown(close);
    fireEvent.pointerDown(close);
    fireEvent.pointerUp(close);
    fireEvent.click(close);
    expect(parentClick).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('disparaît après la rémanence quand on quitte la province', () => {
    vi.useFakeTimers();
    const { rerender } = render(<PlaceHover target={target()} {...props} />);
    act(() => { vi.advanceTimersByTime(150); });
    rerender(<PlaceHover target={null} {...props} />);
    act(() => { vi.advanceTimersByTime(60); });
    expect(screen.getByTestId('place-hover')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByTestId('place-hover')).toBeNull();
    vi.useRealTimers();
  });
});
