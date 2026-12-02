/**
 * Sélecteur tactile : ce qu'on ouvre sur un point de la carte, sans survol.
 *
 * Mêmes lignes et mêmes disponibilités que la carte de survol (`placeTargets`) :
 * la province propose Article et Frise (une ligne absente si la cible n'existe
 * pas), l'entité de la dimension active propose son article. La carte s'ouvre
 * au-dessus du doigt quand il y a la place, garde en mémoire le dernier choix
 * et montre un état d'ouverture pour que le geste ne paraisse pas sans effet.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './PlacePicker.module.css';
import type { AreaColorDimension } from '../../stores/mapStore';
import { dimensionLabel, type PlaceActions } from './placeTargets';

const LAST_CHOICE_KEY = 'vectemporel.picker.last';
type Choice = 'article' | 'timeline';
type Busy = Choice | 'entity' | 'drawer' | null;

export interface PlacePickerEntity {
  dimension: AreaColorDimension;
  id: string;
  name: string;
  color?: string;
}

export interface PlacePickerProps {
  x: number;
  y: number;
  province: string;
  entity: PlacePickerEntity | null;
  /** Disponibilités de la province (article, frise). */
  actions: PlaceActions;
  onOpenArticle: () => void;
  onOpenTimeline: () => void;
  onChooseEntity: () => void;
  onOpenDrawer: () => void;
  onClose: () => void;
}

function readLastChoice(): Choice {
  try {
    const value = window.localStorage.getItem(LAST_CHOICE_KEY);
    return value === 'article' ? 'article' : 'timeline';
  } catch {
    return 'timeline';
  }
}

function writeLastChoice(choice: Choice): void {
  try {
    window.localStorage.setItem(LAST_CHOICE_KEY, choice);
  } catch {
    // stockage indisponible : on reste sur l'ordre par défaut
  }
}

export function PlacePicker({
  x,
  y,
  province,
  entity,
  actions,
  onOpenArticle,
  onOpenTimeline,
  onChooseEntity,
  onOpenDrawer,
  onClose,
}: PlacePickerProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [lastChoice] = useState<Choice>(readLastChoice);

  // Fermeture au clavier et au clic extérieur ; focus sur la première ligne.
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const first = node.querySelector<HTMLButtonElement>('button[data-action]');
    first?.focus({ preventScroll: true });

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const buttons = [...node.querySelectorAll<HTMLButtonElement>('button[data-action]')];
      if (buttons.length === 0) return;
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'ArrowDown'
        ? buttons[(index + 1 + buttons.length) % buttons.length]
        : buttons[(index - 1 + buttons.length) % buttons.length];
      next?.focus({ preventScroll: true });
      event.preventDefault();
    };

    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      if (target && node.contains(target)) return;
      if (target instanceof Element && target.closest('.maplibregl-canvas')) return;
      onClose();
    };

    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [onClose]);

  const run = useCallback((kind: Busy, action: () => void) => {
    setBusy(kind);
    if (kind === 'article' || kind === 'timeline') writeLastChoice(kind);
    action();
  }, []);

  const disabled = busy !== null;
  const width = 272;
  const height = 210;
  const left = Math.min(Math.max(12, x - width / 2), Math.max(12, window.innerWidth - width - 12));
  // Au-dessus du doigt quand il y a la place : la main ne couvre pas la cible.
  const above = y - height - 18;
  const top = above > 12 ? above : Math.min(y + 18, Math.max(12, window.innerHeight - height - 12));

  const provinceRows: { choice: Choice; label: string; hint: string; action: () => void }[] = [];
  if (actions.article) {
    provinceRows.push({
      choice: 'article',
      label: 'Article',
      hint: `Ouvrir l’article Wikipédia de ${province}`,
      action: onOpenArticle,
    });
  }
  if (actions.timeline) {
    provinceRows.push({
      choice: 'timeline',
      label: 'Frise',
      hint: `Ouvrir la frise du lieu pour ${province}`,
      action: onOpenTimeline,
    });
  }
  if (lastChoice === 'article') provinceRows.sort((a) => (a.choice === 'article' ? -1 : 1));

  return (
    <div
      ref={ref}
      className={styles['picker']}
      style={{ left, top, width }}
      role="menu"
      aria-label={`Ouvrir ${province}`}
      data-testid="place-picker"
    >
      <header className={styles['head']}>
        <p className={styles['title']}>{province}</p>
        <button
          type="button"
          className={styles['close']}
          onClick={onClose}
          aria-label="Fermer"
          data-action="close"
          data-testid="pick-close"
        >
          ×
        </button>
      </header>

      {provinceRows.map((row) => (
        <button
          key={row.choice}
          type="button"
          className={styles['row']}
          onClick={() => { run(row.choice, row.action); }}
          disabled={disabled}
          aria-label={row.hint}
          data-action={row.choice}
          data-testid={`pick-${row.choice}`}
        >
          <span className={styles['kind']}>{row.label}</span>
          <span className={styles['name']}>
            {busy === row.choice ? 'Ouverture…' : province}
          </span>
        </button>
      ))}

      {entity && (
        <button
          type="button"
          className={styles['row']}
          onClick={() => { run('entity', onChooseEntity); }}
          disabled={disabled}
          aria-label={`Ouvrir l’article de ${entity.name}`}
          data-action="entity"
          data-testid="pick-entity"
        >
          <span className={styles['kind']}>
            <i className={styles['dot']} style={{ background: entity.color ?? '#888' }} aria-hidden="true" />
            {dimensionLabel(entity.dimension)}
          </span>
          <span className={styles['name']}>
            {busy === 'entity' ? 'Ouverture…' : entity.name}
          </span>
        </button>
      )}

      <button
        type="button"
        className={styles['more']}
        onClick={() => { run('drawer', onOpenDrawer); }}
        disabled={disabled}
        data-action="drawer"
        data-testid="pick-drawer"
      >
        {busy === 'drawer' ? 'Ouverture…' : 'Fiche détaillée'}
      </button>
    </div>
  );
}
