/**
 * Carte unique au survol : la légende du point et ce qu'on peut en ouvrir.
 *
 * Quatre règles de conduite, qui font la différence entre une infobulle et une
 * carte qu'on peut réellement utiliser :
 *   1. apparition différée — un survol en balayage ne clignote pas ;
 *   2. ancrage — la carte s'affiche là où le point a été rencontré et n'en
 *      bouge plus : suivre le pointeur la faisait sauter à chaque pixel ;
 *   3. épinglage — dès que le pointeur entre dans la carte, elle se fige et
 *      reste cliquable ;
 *   4. rémanence — le temps d'aller du point vers la carte sans qu'elle se
 *      dissipe ; un autre point la remplace immédiatement.
 *
 * La fermeture est immédiate : aucune minuterie ne peut la faire réapparaître.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './PlaceHover.module.css';
import type { LegendRow, PlaceActions } from './placeTargets';

const SHOW_DELAY_MS = 110;
const HIDE_DELAY_MS = 160;
/** Largeur de la carte : sert au calcul de position, le CSS la fixe. */
const CARD_WIDTH = 300;
const EDGE = 12;

export interface HoverTarget {
  /** Clé de comparaison : province ou entité survolée. */
  key: string;
  province: string;
  /** Nom affiché (province ou entité). */
  title: string;
  kind: 'province' | 'entity';
  /** Entité nommée par une étiquette de carte, quand la cible en est une. */
  entity?: { dimension: string; id: string; name: string };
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
  /** Point d'ancrage figé à l'apparition : la carte ne suit plus la souris. */
  anchor: { x: number; y: number };
}

function formatPopulation(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return new Intl.NumberFormat('fr-FR').format(Math.round(value));
}

/** Ramène une valeur dans [min, max] même si la fenêtre est plus petite. */
function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

export function PlaceHover({
  target,
  pinnedTarget,
  onDismiss,
  onOpenArticle,
  onOpenTimeline,
  onOpenEntity,
}: PlaceHoverProps): React.JSX.Element | null {
  const [shown, setShownState] = useState<Shown | null>(null);
  const [size, setSize] = useState({ width: CARD_WIDTH, height: 200 });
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
  /** Une fermeture explicite interdit toute réapparition jusqu'au prochain point. */
  const closedRef = useRef(false);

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
      // Retour sur le même point après fermeture : on réautorise l'affichage.
      if (closedRef.current && current?.target.key !== target.key) closedRef.current = false;
      if (closedRef.current && current === null) {
        // Le pointeur est revenu sur le point fermé : on l'affiche de nouveau.
        closedRef.current = false;
      }
      if (closedRef.current) return;
      // Même point : on rafraîchit le contenu sans bouger l'ancrage.
      if (current?.target.key === target.key) {
        setShown({ ...current, target });
        return;
      }
      // Un autre point arrive : s'il est épinglé, rien ne bouge sous la main.
      if (current?.pinned) return;
      showTimer.current = setTimeout(() => {
        showTimer.current = null;
        setShown({ target, pinned: false, anchor: { x: target.x, y: target.y } });
      }, SHOW_DELAY_MS);
      return;
    }

    // Plus rien sous le pointeur : le prochain point repart à zéro.
    closedRef.current = false;
    // Rémanence avant de replier, sauf si épinglé.
    if (!current || current.pinned) return;
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      setShown(null);
    }, HIDE_DELAY_MS);
  }, [target, pinnedTarget, clearTimers, setShown]);

  useEffect(() => clearTimers, [clearTimers]);

  /** Fermeture : l'état passe à « rien » tout de suite, sans rémanence. */
  const handleClose = useCallback(() => {
    clearTimers();
    closedRef.current = true;
    setShown(null);
    onDismiss?.();
  }, [clearTimers, onDismiss, setShown]);

  // Fermeture au tap hors de la carte : au doigt, Échap n'existe pas.
  const dismissible = Boolean(onDismiss && pinnedTarget);
  useEffect(() => {
    if (!dismissible) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const node = cardRef.current;
      if (node && event.target instanceof Node && node.contains(event.target)) return;
      handleClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [dismissible, handleClose]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      if (shownRef.current === null && !pinnedTarget) return;
      handleClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [handleClose, pinnedTarget]);

  // Une cible épinglée par un tap a la priorité : elle s'affiche sans délai.
  const view: Shown | null = pinnedTarget
    ? { target: pinnedTarget, pinned: true, anchor: { x: pinnedTarget.x, y: pinnedTarget.y } }
    : shown;
  const visible = view !== null;

  /**
   * Couloir d'approche : dès que le pointeur arrive à moins de 24 px de la
   * carte, elle s'épingle et cesse de bouger. Sans ça, le trajet du point vers
   * les boutons traverse d'autres provinces et la carte se remplace sous la
   * main — on ne peut jamais cliquer.
   */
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
      if (near && !current.pinned) setShown({ ...current, pinned: true });
      else if (!near && current.pinned && !node.contains(event.target as Node)) {
        setShown({ ...current, pinned: false });
      }
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [visible, setShown]);

  // Taille réelle de la carte : sert à la fois au placement et au retournement.
  useEffect(() => {
    const node = cardRef.current;
    if (!node) return undefined;
    const measure = (): void => {
      const rect = node.getBoundingClientRect();
      setSize((previous) => (
        Math.abs(previous.width - rect.width) > 1 || Math.abs(previous.height - rect.height) > 1
          ? { width: rect.width, height: rect.height }
          : previous
      ));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible, view?.target.key, view?.target.rows.length]);

  const stop = useCallback((event: { stopPropagation: () => void }) => {
    // Sans ça, le clic remonte jusqu'à la carte : elle sélectionne la zone
    // située sous le bouton et repose aussitôt la carte — la croix ne fermait
    // jamais rien.
    event.stopPropagation();
  }, []);

  if (!view) return null;

  const { target: current, anchor } = view;
  const population = formatPopulation(current.population);

  // Placement à partir de l'ancrage figé : à droite du point, ou au-dessus
  // quand le bas de l'écran n'a pas la place. Le calcul ne dépend pas de
  // l'épinglage, donc la carte ne sursaute pas quand elle s'épingle.
  const viewportWidth = typeof window === 'undefined' ? 1024 : window.innerWidth;
  const viewportHeight = typeof window === 'undefined' ? 768 : window.innerHeight;
  const width = Math.min(size.width, viewportWidth - 2 * EDGE);
  const height = size.height;
  const left = clamp(anchor.x + 16, EDGE, viewportWidth - width - EDGE);
  const below = anchor.y + 16;
  const above = anchor.y - height - 16;
  const top = below + height > viewportHeight - EDGE && above >= EDGE
    ? above
    : clamp(below, EDGE, viewportHeight - height - EDGE);

  return (
    <div
      ref={cardRef}
      onPointerDown={stop}
      onPointerUp={stop}
      onMouseDown={stop}
      onTouchStart={stop}
      onWheel={stop}
      onClick={stop}
      onDoubleClick={stop}
      className={[styles['card'], view.pinned ? styles['pinned'] : ''].filter(Boolean).join(' ')}
      style={{ left, top }}
      role="group"
      aria-label={`Actions pour ${current.title}`}
      data-testid="place-hover"
      onPointerEnter={() => { setShown({ target: current, pinned: true, anchor }); }}
      onPointerLeave={() => { setShown({ target: current, pinned: false, anchor }); }}
    >
      <header className={styles['head']}>
        <span className={styles['title']}>{current.title}</span>
        {population && <span className={styles['population']}>{population}</span>}
        {onDismiss && (
          <button
            type="button"
            className={styles['close']}
            onClick={(event) => { event.stopPropagation(); handleClose(); }}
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
        </div>
      )}
    </div>
  );
}
