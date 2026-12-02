/**
 * Sélecteur affiché au premier clic sur la carte : deux cibles nommées, la
 * province et la zone colorée (l'entité de la dimension active). Un second
 * clic sur la carte ouvre la cible choisie.
 */

import { useEffect, useRef } from 'react';
import styles from './PlacePicker.module.css';
import type { AreaColorDimension } from '../../stores/mapStore';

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
  onChooseProvince: () => void;
  onChooseEntity: () => void;
  onOpenDrawer: () => void;
  onClose: () => void;
}

const DIMENSION_LABEL: Record<AreaColorDimension, string> = {
  ruler: 'Souverain',
  culture: 'Culture',
  religion: 'Religion',
  religionGeneral: 'Foi',
  population: 'Population',
};

export function PlacePicker({
  x,
  y,
  province,
  entity,
  onChooseProvince,
  onChooseEntity,
  onOpenDrawer,
  onClose,
}: PlacePickerProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      if (target && node.contains(target)) return;
      // Un clic sur la carte n'est pas « ailleurs » : MapView l'interprète
      // comme le second clic (ouvrir la cible) ou comme un changement de cible.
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

  const left = Math.min(Math.max(12, x - 130), Math.max(12, window.innerWidth - 280));
  const top = Math.min(Math.max(12, y + 14), Math.max(12, window.innerHeight - 180));

  return (
    <div
      ref={ref}
      className={styles['picker']}
      style={{ left, top }}
      role="group"
      aria-label="Choisir quoi ouvrir"
      data-testid="place-picker"
    >
      <p className={styles['hint']}>Ouvrir…</p>
      <button type="button" className={styles['row']} onClick={onChooseProvince} data-testid="pick-province">
        <span className={styles['kind']}>Province</span>
        <span className={styles['name']}>{province}</span>
      </button>
      {entity && (
        <button type="button" className={styles['row']} onClick={onChooseEntity} data-testid="pick-entity">
          <span className={styles['kind']}>
            <i className={styles['dot']} style={{ background: entity.color ?? '#888' }} aria-hidden="true" />
            {DIMENSION_LABEL[entity.dimension]}
          </span>
          <span className={styles['name']}>{entity.name}</span>
        </button>
      )}
      <button type="button" className={styles['more']} onClick={onOpenDrawer} data-testid="pick-drawer">
        Fiche détaillée
      </button>
    </div>
  );
}
