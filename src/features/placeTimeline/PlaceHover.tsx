/**
 * Carte unique au survol : la légende du point et ce qu'on peut en ouvrir.
 *
 * Trois règles de conduite, qui font la différence entre une infobulle et une
 * carte qu'on peut réellement utiliser :
 *   1. apparition différée — un survol en balayage ne clignote pas ;
 *   2. épinglage — dès que le pointeur entre dans la carte, sa position et son
 *      contenu se figent, sinon elle disparaîtrait au moment du clic ;
 *   3. rémanence — le temps d'aller du point vers la carte sans qu'elle se
 *      dissipe ; un autre point la remplace immédiatement.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './PlaceHover.module.css';
import type { LegendRow, PlaceActions } from './placeTargets';

const SHOW_DELAY_MS = 110;
const HIDE_DELAY_MS = 160;

export interface HoverTarget {
  /** Clé de comparaison : province ou entité survolée. */
  key: string;
  province: string;
  /** Nom affiché (province ou entité). */
  title: string;
  kind: 'province' | 'entity';
  population?: number | null;
  rows: LegendRow[];
  actions: PlaceActions;
  x: number;
  y: number;
}

export interface PlaceHoverProps {
  /** Cible survolée (souris). */
  target: HoverTarget | null;
  /**
   * Cible épinglée par un tap : elle s'affiche immédiatement, reste ouverte et
   * ignore le survol. C'est la même carte que sur desktop, sans le survol.
   */
  pinnedTarget?: HoverTarget | null;
  onDismiss?: () => void;
  onOpenArticle: (target: HoverTarget) => void;
  onOpenTimeline: (target: HoverTarget) => void;
  onOpenEntity: (target: HoverTarget, row: LegendRow) => void;
  onOpenDrawer?: (target: HoverTarget) => void;
}

interface Shown {
  target: HoverTarget;
  pinned: boolean;
}

function formatPopulation(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return new Intl.NumberFormat('fr-FR').format(Math.round(value));
}

export function PlaceHover({
  target,
  pinnedTarget,
  onDismiss,
  onOpenArticle,
  onOpenTimeline,
  onOpenEntity,
  onOpenDrawer,
}: PlaceHoverProps): React.JSX.Element | null {
  const [shown, setShownState] = useState<Shown | null>(null);
  const [measured, setMeasured] = useState(0);
  // Miroir synchrone de l'état : l'effet de survol ne dépend que de `target`,
  // sinon chaque mise à jour relancerait les minuteries.
  const shownRef = useRef<Shown | null>(null);
  const setShown = useCallback((next: Shown | null) => {
    shownRef.current = next;
    setShownState(next);
  }, []);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (showTimer.current) { clearTimeout(showTimer.current); showTimer.current = null; }
    if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
  }, []);

  useEffect(() => {
    // Une cible épinglée par un tap ignore complètement le survol.
    if (pinnedTarget !== null && pinnedTarget !== undefined) return;
    clearTimers();
    const current = shownRef.current;

    if (target) {
      // Même point : on rafraîchit le contenu (l'année ou la population peut
      // changer) sans toucher à l'état d'épinglage.
      if (current?.target.key === target.key) {
        setShown({ target, pinned: current.pinned });
        return;
      }
      // Un autre point arrive : s'il est épinglé, rien ne bouge sous la main.
      if (current?.pinned) return;
      showTimer.current = setTimeout(() => {
        setShown({ target, pinned: false });
      }, SHOW_DELAY_MS);
      return;
    }

    // Plus rien sous le pointeur : rémanence avant de replier, sauf si épinglé.
    if (!current || current.pinned) return;
    hideTimer.current = setTimeout(() => { setShown(null); }, HIDE_DELAY_MS);
  }, [target, pinnedTarget, clearTimers, setShown]);

  useEffect(() => clearTimers, [clearTimers]);

  // Fermeture au tap hors de la carte : au doigt, Échap n'existe pas.
  const dismissible = Boolean(onDismiss && pinnedTarget);
  useEffect(() => {
    if (!dismissible || !onDismiss) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const node = cardRef.current;
      if (node && event.target instanceof Node && node.contains(event.target)) return;
      onDismiss();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [dismissible, onDismiss]);

  useEffect(() => {
    if (!onDismiss) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onDismiss();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onDismiss]);

  /**
   * Couloir d'approche : dès que le pointeur arrive à moins de 24 px de la
   * carte, elle s'épingle et cesse de bouger. Sans ça, le trajet du point vers
   * les boutons traverse d'autres provinces et la carte se remplace sous la
   * main — on ne peut jamais cliquer.
   */
  // Une cible épinglée par un tap a la priorité : elle s'affiche sans délai et
  // sans passer par l'état de survol.
  const view = pinnedTarget ? { target: pinnedTarget, pinned: true } : shown;
  const visible = view !== null;
  useEffect(() => {
    if (!visible) return undefined;
    const onMove = (event: PointerEvent): void => {
      const node = cardRef.current;
      const current = shownRef.current;
      if (!node || !current) return;
      const rect = node.getBoundingClientRect();
      const margin = 24;
      const near = event.clientX >= rect.left - margin && event.clientX <= rect.right + margin
        && event.clientY >= rect.top - margin && event.clientY <= rect.bottom + margin;
      if (near && !current.pinned) setShown({ target: current.target, pinned: true });
      else if (!near && current.pinned && !node.contains(event.target as Node)) {
        setShown({ target: current.target, pinned: false });
      }
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [visible, setShown]);

  useLayoutEffect(() => {
    const node = cardRef.current;
    if (!node) return;
    const height = node.getBoundingClientRect().height;
    if (Math.abs(height - measured) > 1) setMeasured(height);
  }, [measured, view?.target.key, view?.target.rows.length, view?.pinned]);

  const stop = useCallback((event: React.PointerEvent | React.MouseEvent) => {
    // Sans ça, le clic remonte jusqu'à la carte : elle sélectionne la zone
    // située sous le bouton et repose aussitôt la carte — la croix ne fermait
    // jamais rien.
    event.stopPropagation();
  }, []);

  if (!view) return null;

  const { target: current, pinned } = view;
  const population = formatPopulation(current.population);
  // La hauteur vient de la mesure, pas d'une constante : au-delà de quatre
  // lignes, une valeur fixe laissait la carte sortir de l'écran.
  const height = measured > 0 ? measured : 210;
  const margin = 12;
  const left = Math.min(
    Math.max(margin, current.x + 16),
    Math.max(margin, window.innerWidth - 300 - margin),
  );
  const above = current.y - height - 20;
  const top = pinned && above > margin
    ? above
    : Math.min(Math.max(margin, current.y + 16), Math.max(margin, window.innerHeight - height - margin));



  return (
    <div
      ref={cardRef}
      onPointerDown={stop}
      onPointerUp={stop}
      onClick={stop}
      onDoubleClick={stop}
      className={[styles['card'], pinned ? styles['pinned'] : ''].filter(Boolean).join(' ')}
      style={{ left, top }}
      role="group"
      aria-label={`Actions pour ${current.title}`}
      data-testid="place-hover"
      onPointerEnter={() => { setShown({ target: current, pinned: true }); }}
      onPointerLeave={() => { setShown({ target: current, pinned: false }); }}
    >
      <header className={styles['head']}>
        <span className={styles['title']}>{current.title}</span>
        {population && <span className={styles['population']}>{population}</span>}
        {onDismiss && (
          <button
            type="button"
            className={styles['close']}
            onClick={onDismiss}
            aria-label="Fermer"
            data-testid="hover-close"
          >
            ×
          </button>
        )}
      </header>

      {current.rows.length > 0 && (
        <ul className={styles['legend']}>
          {current.rows.map((row) => (
            <li key={`${row.dimension}:${row.entityId ?? row.name}`}>
              <button
                type="button"
                className={styles['legendRow']}
                onClick={() => { onOpenEntity(current, row); }}
                title={`Ouvrir l’article de ${row.name}`}
              >
                <i className={styles['dot']} style={{ background: row.color ?? '#8899aa' }} aria-hidden="true" />
                <span className={styles['label']}>{row.label}</span>
                <span className={styles['name']}>{row.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {(current.actions.article || current.actions.timeline) && (
        <div className={styles['actions']}>
          {current.actions.article && (
            <button
              type="button"
              className={styles['action']}
              onClick={() => { onOpenArticle(current); }}
              data-testid="hover-article"
            >
              Article
            </button>
          )}
          {current.actions.timeline && (
            <button
              type="button"
              className={styles['action']}
              onClick={() => { onOpenTimeline(current); }}
              data-testid="hover-timeline"
            >
              Frise
            </button>
          )}
          {onOpenDrawer && (
            <button
              type="button"
              className={styles['ghost']}
              onClick={() => { onOpenDrawer(current); }}
              data-testid="hover-drawer"
            >
              Fiche
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default PlaceHover;
