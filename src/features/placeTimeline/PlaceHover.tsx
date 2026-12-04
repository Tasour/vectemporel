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
import { createPortal } from 'react-dom';
import styles from './PlaceHover.module.css';
import { geoPointAt, screenPointFor } from './mapProjection';
import type { LegendRow, PlaceActions } from './placeTargets';

const SHOW_DELAY_MS = 110;
const HIDE_DELAY_MS = 160;
/** Largeur de la carte : sert au calcul de position, le CSS la fixe. */
const CARD_WIDTH = 300;
const EDGE = 12;
/** Durée d'appui avant de passer en déplacement, au doigt. */
const LONG_PRESS_MS = 350;
/** Au-delà, le geste est un déplacement : le clic qui suit est avalé. */
const DRAG_THRESHOLD_PX = 4;
/** Pas de déplacement au clavier. */
const KEY_STEP_PX = 16;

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
  x?: number;
  y?: number;
  /** Point géographique exact : la carte et sa ligne de rappel s'y accrochent. */
  lng?: number;
  lat?: number;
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
  /** Ancrage écran de secours quand la projection géographique est absente. */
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
  /**
   * Épingle posée par un clic sur la carte : la carte reste à cet endroit,
   * quels que soient les mouvements du pointeur ou de la carte. C'est le seul
   * moyen d'atteindre les boutons quand la carte suit la souris.
   */
  const [pinnedAt, setPinnedAt] = useState<Shown | null>(null);
  const [, setSize] = useState({ width: CARD_WIDTH, height: 200 });
  // Miroir synchrone de l'état : l'effet de survol ne dépend que de `target`,
  // sinon chaque mise à jour relancerait les minuteries.
  const shownRef = useRef<Shown | null>(null);
  const setShown = useCallback((next: Shown | null) => {
    shownRef.current = next;
    setShownState(next);
  }, []);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const leaderPathRef = useRef<SVGPathElement | null>(null);
  /** Position du pointeur, lue à chaque image : le point suit le curseur au pixel. */
  const pointerRef = useRef({ x: Number.NaN, y: Number.NaN });
  /** Déplacement choisi par l'utilisateur, remis à zéro à chaque nouvelle cible. */
  /**
   * Déplacement de la carte, rangé avec la clé de la cible qu'il concerne :
   * une autre cible repart donc naturellement à zéro, sans effet ni état
   * ajusté pendant le rendu.
   */
  const [dragOffset, setDragOffset] = useState<{ key: string | null; x: number; y: number }>({
    key: null,
    x: 0,
    y: 0,
  });
  const dragOffsetRef = useRef<{ key: string | null; x: number; y: number }>({ key: null, x: 0, y: 0 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Vrai juste après un glissement : le clic suivant ne doit rien déclencher. */
  const swallowClickRef = useRef(false);
  const [dragging, setDragging] = useState(false);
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
        setShown({ target, pinned: false, anchor: { x: target.x ?? 0, y: target.y ?? 0 } });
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

  const clearLongPress = useCallback(() => {
    if (longPressRef.current) {
      clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  }, []);

  // Une cible épinglée par un tap a la priorité : elle s'affiche sans délai.
  const view: Shown | null = pinnedAt ?? (pinnedTarget
    ? { target: pinnedTarget, pinned: true, anchor: { x: pinnedTarget.x ?? 0, y: pinnedTarget.y ?? 0 } }
    : shown);
  const viewKey = view?.target.key ?? null;
  /** Épingle réelle : la carte ne doit plus suivre le pointeur du tout. */
  const pinnedRef = useRef(false);
  /** Point d'ancrage de l'épingle : l'endroit cliqué, pas le pointeur. */
  const pinnedAnchorRef = useRef({ x: Number.NaN, y: Number.NaN });
  // Tenir à jour l'état d'épingle et son point d'ancrage pour la boucle.
  useEffect(() => {
    pinnedRef.current = Boolean(view?.pinned);
    const anchor = view?.anchor;
    if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
      pinnedAnchorRef.current = { x: anchor.x, y: anchor.y };
    }
  }, [view?.pinned, view?.anchor]);

  // Une autre cible n'hérite pas du déplacement de la précédente.
  const offset = dragOffset.key === viewKey ? dragOffset : { x: 0, y: 0 };
  const moveTo = useCallback((x: number, y: number) => {
    dragOffsetRef.current = { key: viewKey, x, y };
    setDragOffset({ key: viewKey, x, y });
  }, [viewKey]);

  /** Démarre un déplacement : le pointeur est capturé jusqu'au relâchement. */
  const startDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const node = cardRef.current;
    if (!node) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
      moved: false,
    };
    setDragging(true);
    try { node.setPointerCapture(event.pointerId); } catch { /* déjà relâché */ }
  }, [offset.x, offset.y]);

  const onCardPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    // Un bouton, un champ ou un lien garde son rôle : jamais de déplacement.
    const interactive = (event.target as HTMLElement).closest('button, input, a, select, textarea');
    if (interactive) return;
    const onHandle = Boolean((event.target as HTMLElement).closest('[data-drag-handle]'));
    if (event.pointerType === 'mouse' || onHandle) {
      startDrag(event);
      return;
    }
    // Au doigt : appui long, sinon c'est un simple contact.
    clearLongPress();
    const pending = event;
    longPressRef.current = setTimeout(() => {
      longPressRef.current = null;
      startDrag(pending);
    }, LONG_PRESS_MS);
  }, [clearLongPress, startDrag]);

  const onCardPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    drag.moved = true;
    moveTo(drag.originX + dx, drag.originY + dy);
  }, [moveTo]);

  const endDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    clearLongPress();
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setDragging(false);
    try { cardRef.current?.releasePointerCapture(event.pointerId); } catch { /* déjà relâché */ }
    if (drag.moved) {
      // Le clic qui suit un glissement ne doit pas activer un bouton.
      swallowClickRef.current = true;
      // Une carte que l'on a déplacée reste en place : sinon elle disparaît
      // dès que le pointeur la quitte, et le geste semble n'avoir servi à rien.
      const current = shownRef.current;
      if (current && !current.pinned) setShown({ ...current, pinned: true });
    }
  }, [clearLongPress, setShown]);

  /** Fermeture : l'état passe à « rien » tout de suite, sans rémanence. */
  const handleClose = useCallback(() => {
    clearTimers();
    closedRef.current = true;
    setPinnedAt(null);
    setShown(null);
    onDismiss?.();
  }, [clearTimers, onDismiss, setShown]);

  // Fermeture au tap hors de la carte : au doigt, Échap n'existe pas.
  const dismissible = Boolean(onDismiss && (pinnedTarget ?? pinnedAt));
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

  // Épingle au clic : on écoute le canevas de la carte, pas nos propres
  // surfaces, pour ne pas épingler quand on interagit avec la carte.
  useEffect(() => {
    let downAt: { x: number; y: number; stamp: number } | null = null;
    const isMapSurface = (target: EventTarget | null): boolean => {
      const element = target instanceof Element ? target : null;
      if (!element) return false;
      if (element.closest(`[data-testid="place-hover"]`)) return false;
      return Boolean(element.closest('.maplibregl-canvas'));
    };
    const onDown = (event: PointerEvent): void => {
      if (!isMapSurface(event.target)) return;
      downAt = { x: event.clientX, y: event.clientY, stamp: performance.now() };
    };
    const onUp = (event: PointerEvent): void => {
      if (!downAt) return;
      const moved = Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y);
      const quick = performance.now() - downAt.stamp < 600;
      downAt = null;
      if (moved > 6 || !quick) return;
      const current = shownRef.current;
      if (!current) return;
      // Le point d'épingle est le lieu exact du clic.
      setPinnedAt({ target: current.target, pinned: true, anchor: { x: event.clientX, y: event.clientY } });
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
    };
  }, []);

  // Le pointeur est enregistré une fois pour toutes, sans état React.
  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return;
      pointerRef.current = { x: event.clientX, y: event.clientY };
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => { window.removeEventListener('pointermove', onMove); };
  }, []);

  /**
   * Suivi à l'image : le point colle au curseur, la carte suit avec une courte
   * inertie. Tout est écrit en impératif — aucun rendu React par image.
   */
  useEffect(() => {
    if (!visible) return undefined;
    let frame = 0;
    const smooth = { x: Number.NaN, y: Number.NaN };
    const step = (): void => {
      frame = requestAnimationFrame(step);
      const card = cardRef.current;
      if (!card) return;
      const target = shownRef.current?.target;
      if (!target) return;

      // Le point est collé à la surface du globe : on lit le lieu sous le
      // curseur puis on le reprojette. Carte immobile → il suit le curseur au
      // pixel ; sphère tournée ou zoomée → il reste sur le même lieu.
      let ax = Number.NaN;
      let ay = Number.NaN;
      // Une carte épinglée ne suit plus rien : elle reste où l'on a cliqué.
      if (pinnedRef.current) {
        const anchor = pinnedAnchorRef.current;
        ax = anchor.x;
        ay = anchor.y;
      }
      const pointer = pointerRef.current;
      if (!pinnedRef.current && Number.isFinite(pointer.x) && Number.isFinite(pointer.y)) {
        const geo = geoPointAt(pointer.x, pointer.y);
        const screen = geo ? screenPointFor(geo.lng, geo.lat) : null;
        if (screen) { ax = screen.x; ay = screen.y; }
        else { ax = pointer.x; ay = pointer.y; }
      }
      if (!Number.isFinite(ax) || !Number.isFinite(ay)) {
        ax = shownRef.current?.anchor.x ?? 0;
        ay = shownRef.current?.anchor.y ?? 0;
      }

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = card.offsetWidth || CARD_WIDTH;
      const h = card.offsetHeight || 200;
      const drag = dragOffsetRef.current;
      const dx = drag.key === target.key ? drag.x : 0;
      const dy = drag.key === target.key ? drag.y : 0;

      // Côté choisi selon la place disponible : à droite, à gauche, au-dessus
      // ou en dessous du point, et centré quand les deux côtés se valent.
      const gap = 88;
      const roomRight = vw - ax - EDGE;
      const roomLeft = ax - EDGE;
      let side = 'right';
      if (roomRight < w + gap && roomLeft > roomRight) side = 'left';

      let desiredX = side === 'right' ? ax + gap : ax - gap - w;
      desiredX = clamp(desiredX + dx, EDGE, vw - w - EDGE);
      // Vertical : au-dessus du point quand il y a la place, sinon en dessous.
      // Combiné au choix gauche/droite, la carte se pose en diagonale et la
      // ligne garde une pente lisible.
      const aboveRoom = ay - EDGE;
      const belowRoom = vh - ay - EDGE;
      let vertical = 'above';
      if (aboveRoom < h + 48 && belowRoom > aboveRoom) vertical = 'below';
      let desiredY = vertical === 'above' ? ay - h - 44 + dy : ay + 44 + dy;
      desiredY = clamp(desiredY, EDGE, vh - h - EDGE);

      // La carte suit avec une inertie courte (~90 ms) : elle accompagne la
      // souris sans coller à la main, ce qui garde les boutons atteignables.
      if (!Number.isFinite(smooth.x)) { smooth.x = desiredX; smooth.y = desiredY; }
      // Pointeur dans la carte : on fige pour laisser cliquer.
      if (!pinnedRef.current) {
        smooth.x += (desiredX - smooth.x) * 0.35;
        smooth.y += (desiredY - smooth.y) * 0.35;
      }

      const x = smooth.x;
      const y = smooth.y;
      card.style.transform = `translate3d(${String(Math.round(x))}px, ${String(Math.round(y))}px, 0)`;

      // Ligne de rappel : courbe douce du point jusqu'au bord de la carte.
      const path = leaderPathRef.current;
      if (path) {
        // Entrée de la ligne sur le bord le plus proche du point.
        const onRight = ax >= x + w / 2;
        // Le point est à droite de la carte : on entre par le bord droit.
        const targetX = Math.round(onRight ? x + w : x);
        // Entrée sur le bord horizontal le plus proche du point.
        const targetY = Math.round(smooth.y < ay ? y + h - 14 : y + 14);
        const fromX = Math.round(ax);
        const fromY = Math.round(ay);
        const midX = Math.round((fromX + targetX) / 2);
        path.setAttribute(
          'd',
          `M${String(fromX)},${String(fromY)} C${String(midX)},${String(fromY)} `
            + `${String(midX)},${String(targetY)} ${String(targetX)},${String(targetY)}`,
        );
      }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [visible, dragOffset]);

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

  const card = (
    <div
      ref={cardRef}
      onPointerDown={onCardPointerDown}
      onPointerMove={onCardPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onMouseDown={stop}
      onTouchStart={stop}
      onWheel={stop}
      onClickCapture={(event) => {
        // Après un glissement, on avale le clic : sinon relâcher sur un bouton
        // ouvrirait un article que l'utilisateur n'a pas visé.
        if (swallowClickRef.current) {
          swallowClickRef.current = false;
          event.stopPropagation();
          event.preventDefault();
        }
      }}
      onClick={stop}
      onDoubleClick={stop}
      className={[
        styles['card'],
        view.pinned ? styles['pinned'] : '',
        dragging ? styles['dragging'] : '',
      ].filter(Boolean).join(' ')}
      style={{ left: 0, top: 0 }}
      role="group"
      aria-label={`Actions pour ${current.title}`}
      data-testid="place-hover"
      onPointerEnter={() => { setShown({ target: current, pinned: true, anchor }); }}
      onPointerLeave={() => { setShown({ target: current, pinned: false, anchor }); }}
    >
      <header
        className={styles['head']}
        data-drag-handle=""
        tabIndex={0}
        role="button"
        aria-label={`Déplacer la carte de ${current.title} — glisser, ou flèches avec Maj`}
        title="Glisser pour déplacer — double-clic pour recentrer"
        onKeyDown={(event) => {
          const step = event.shiftKey ? KEY_STEP_PX * 4 : KEY_STEP_PX;
          const deltas: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step],
            ArrowDown: [0, step],
          };
          const delta = deltas[event.key];
          if (!delta) return;
          event.preventDefault();
          moveTo(offset.x + delta[0], offset.y + delta[1]);
        }}
        onDoubleClick={() => { moveTo(0, 0); }}
      >
        <span className={styles['grip']} aria-hidden="true" />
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

  // Portail : sans lui, la carte reste enfermée dans le contexte d'empilement
  // de la carte MapLibre (z-index 1) et passe DERRIÈRE la frise dès qu'on la
  // déplace dessus — le geste semblait alors annuler la carte.
  const layer = (
    <>
      <svg className={styles['leader']} aria-hidden="true" data-testid="hover-leader">
        <path ref={leaderPathRef} className={styles['leaderPath']} d="" />
      </svg>
      {card}
    </>
  );
  return typeof document === 'undefined' ? layer : createPortal(layer, document.body);
}
