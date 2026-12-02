/**
 * VisTimelineWrapper Component
 * React wrapper for vis-timeline library with epic item rendering support.
 *
 * **vis-timeline est un pur afficheur.** Le wrapper est le seul écrivain de la
 * fenêtre : il ne réécoute jamais `rangechange`/`rangechanged` pour renvoyer une
 * position, donc une frame en retard de vis ne peut pas déplacer la frise.
 *
 * Le trait rouge n'est pas un marqueur vis : c'est un élément CSS fixe au
 * centre (voir Timeline). L'année sous le trait est donc, par construction,
 * le centre de la fenêtre — y compris pendant un geste.
 *
 * Requirements: 5.1, 10.1, 10.7, 10.8, 11.1, 11.2
 */

import React, { forwardRef, useRef, useEffect, useCallback, useImperativeHandle, type ForwardedRef } from 'react';
import { Timeline as VisTimeline } from 'vis-timeline';
import { DataSet } from 'vis-data';
import 'vis-timeline/styles/vis-timeline-graph2d.css';
import {
  advanceMotion,
  advanceProgram,
  applyGestureInput,
  cancelProgram,
  clamp,
  clampCenterForSpan,
  createGestureState,
  createProgramState,
  DRAG_GESTURE_GAP_MS,
  MAX_SPAN_MS,
  MAX_YEAR,
  MIN_SPAN_MS,
  MIN_YEAR,
  msForYear,
  normalizeWheelDelta,
  PROGRAM_ZOOM_MS,
  resetGestureToWindow,
  startProgram,
  type GestureState,
  type ProgramState,
  yearForMs,
  YEAR_MS,
} from './kinematics';
import styles from './VisTimelineWrapper.module.css';

export const EPIC_ITEM_CLASS = 'epic-item';

/** Une frame de la frise : année sous le trait, largeur, vitesse et phase. */
export interface TimelineFrame {
  /** Année au centre de la fenêtre — celle que le trait rouge désigne. */
  year: number;
  spanYears: number;
  /** Vitesse du geste en années par seconde (0 hors geste). */
  velocityYearsPerSecond: number;
  /** Largeur utile de la frise en pixels. */
  width: number;
  phase: 'user' | 'program';
}

function findTouch(
  list: { length: number; item(index: number): React.Touch | null },
  identifier: number,
): React.Touch | undefined {
  for (let index = 0; index < list.length; index += 1) {
    const touch = list.item(index);
    if (touch?.identifier === identifier) return touch;
  }
  return undefined;
}

export interface TimelineOptions {
  width?: string;
  height?: number;
  zoomMin?: number;
  zoomMax?: number;
  min?: string;
  max?: string;
  start?: string;
  end?: string;
  stack?: boolean;
  showCurrentTime?: boolean;
  editable?: boolean;
  showMajorLabels?: boolean;
  showMinorLabels?: boolean;
  horizontalScroll?: boolean;
  zoomable?: boolean;
  moveable?: boolean;
  timeAxis?: { scale: 'millisecond' | 'second' | 'minute' | 'hour' | 'weekday' | 'day' | 'week' | 'month' | 'year'; step: number };
}

export interface TimelineItem {
  id: string;
  content: string;
  start: Date | string;
  end?: Date | string;
  group?: number;
  type?: 'box' | 'point' | 'range' | 'background';
  className?: string;
  style?: string;
  editable?: boolean;
  title?: string;
}

export interface TimelineGroup {
  id: number;
  content: string;
  className?: string;
  style?: string;
  nestedGroups?: number[];
  visible?: boolean;
}

export interface TimelineClickEvent {
  event: MouseEvent;
  time: Date;
  item: string | null;
}

export interface TimelineMouseEvent {
  time: Date;
}

export interface VisTimelineRef {
  /**
   * Anime la fenêtre pour amener `year` sous le trait. Le trait ne bouge pas :
   * c'est le contenu qui défile. `animate: false` applique la commande
   * immédiatement (autoplay).
   */
  programTo: (year: number, options?: { spanYears?: number; animate?: boolean }) => void;
  /** Zoome autour du trait : le centre (donc l'année choisie) ne bouge pas. */
  zoomBy: (factor: number) => void;
  /** Écrit une fenêtre brute et réaligne la cinématique. */
  setWindow: (start: Date, end: Date) => void;
  setSelection: (ids: string[]) => void;
  getWindow: () => { start: Date; end: Date };
  /** Année au centre de la fenêtre. */
  getCenterYear: () => number;
  /**
   * Année visée : la cible du programme en cours, sinon l'année au centre.
   * Permet d'empiler des commandes rapides (flèches) sans les perdre.
   */
  getTargetYear: () => number;
  fit: () => void;
  moveTo: (time: Date, options?: { animation?: boolean }) => void;
  zoomIn: (percentage: number) => void;
  zoomOut: (percentage: number) => void;
  setOptions: (options: TimelineOptions) => void;
}

export interface VisTimelineWrapperProps {
  options: TimelineOptions;
  items?: TimelineItem[];
  groups?: TimelineGroup[];
  customTimes?: Record<string, string | Date>;
  onTimelineClick?: (event: TimelineClickEvent) => void;
  onInitialWindowApplied?: () => void;
  /** Signale l'état du geste : true dès la première entrée, false à l'atterrissage. */
  onGestureActivity?: (active: boolean) => void;
  /** Frame de la frise, à la rAF, sans passer par React. */
  onFrame?: (frame: TimelineFrame) => void;
  /** Atterrissage : année exacte, une seule fois par geste. */
  onSettle?: (year: number) => void;
  /** Cran haptique : appelé à chaque frame de geste. */
  onHaptic?: (year: number, spanYears: number, fine: boolean) => void;
  onMouseMove?: (event: TimelineMouseEvent) => void;
  onClick?: (event: TimelineClickEvent) => void;
  /** Fenêtre initiale appliquée à la création du timeline */
  initialStart?: string;
  initialEnd?: string;
  /** Active le défilement tactile manuel (mobile) */
  manualPan?: boolean;
  /** Appelé après un glisser pour supprimer le clic résiduel */
  onPanEnd?: () => void;
  className?: string;
}

function VisTimelineWrapperComponent(
  props: VisTimelineWrapperProps,
  ref: ForwardedRef<VisTimelineRef>
): React.JSX.Element {
  const { options, items = [], groups = [], customTimes = {}, initialStart, initialEnd, onTimelineClick, onInitialWindowApplied, onGestureActivity, onFrame, onSettle, onHaptic, onMouseMove, onClick, manualPan = false, onPanEnd, className } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<VisTimeline | null>(null);
  const itemsDataSetRef = useRef<DataSet<TimelineItem> | null>(null);
  const groupsDataSetRef = useRef<DataSet<TimelineGroup> | null>(null);
  const customTimeIdsRef = useRef(new Set());
  const pointerRef = useRef<{ id: number; x: number; width: number } | null>(null);
  const touchRef = useRef<{ identifier: number; x: number; initialX: number; width: number } | null>(null);
  const motionRef = useRef<GestureState>(createGestureState());
  const programRef = useRef<ProgramState>(createProgramState());
  const settleTimerRef = useRef(0);
  const precisionRef = useRef(false);
  const precisionTimerRef = useRef(0);
  const lastWindowCommitRef = useRef(0);
  /** Largeur utile, mise à jour par ResizeObserver (jamais lue en layout). */
  const widthRef = useRef(1);
  const callbacksRef = useRef({ onTimelineClick, onInitialWindowApplied, onGestureActivity, onFrame, onSettle, onHaptic, onMouseMove, onClick });

  useEffect(() => {
    callbacksRef.current = { onTimelineClick, onInitialWindowApplied, onGestureActivity, onFrame, onSettle, onHaptic, onMouseMove, onClick };
  }, [onGestureActivity, onFrame, onHaptic, onInitialWindowApplied, onMouseMove, onClick, onSettle, onTimelineClick]);

  const handleClick = useCallback((properties: { event: MouseEvent; time: Date; item: string | null }) => {
    const clickEvent: TimelineClickEvent = { event: properties.event, time: properties.time, item: properties.item };
    if (properties.item) callbacksRef.current.onClick?.(clickEvent);
    else callbacksRef.current.onTimelineClick?.(clickEvent);
  }, []);

  const handleMouseMove = useCallback((properties: { time: Date }) => {
    callbacksRef.current.onMouseMove?.({ time: properties.time });
  }, []);

  /** Géométrie courante : la cinématique fait foi, la fenêtre vis sert de secours. */
  const geometry = useCallback((): { center: number; span: number } => {
    const state = motionRef.current;
    if (state.span > 0) return { center: state.center, span: state.span };
    const range = timelineRef.current?.getWindow();
    if (!range) return { center: msForYear(1000), span: 500 * YEAR_MS };
    return {
      center: (range.start.getTime() + range.end.getTime()) / 2,
      span: Math.max(range.end.getTime() - range.start.getTime(), MIN_SPAN_MS),
    };
  }, []);

  const writeWindow = useCallback((center: number, span: number) => {
    timelineRef.current?.setWindow(
      new Date(center - span / 2),
      new Date(center + span / 2),
      { animation: false }
    );
  }, []);

  const publishFrame = useCallback((center: number, span: number, phase: 'user' | 'program', velocityPxPerSecond = 0) => {
    const width = widthRef.current;
    const spanYears = span / YEAR_MS;
    callbacksRef.current.onFrame?.({
      year: yearForMs(center),
      spanYears,
      velocityYearsPerSecond: (velocityPxPerSecond * spanYears) / width,
      width,
      phase,
    });
  }, []);

  /** Arrête le geste sur l'année courante, puis committe une seule fois. */
  const finishMotion = useCallback(() => {
    const state = motionRef.current;
    const program = programRef.current;
    window.clearTimeout(settleTimerRef.current);
    if (!timelineRef.current) return;
    if (!state.active && !program.active) return;
    cancelProgram(program, state.center, state.span);
    if (state.frame) {
      cancelAnimationFrame(state.frame);
      state.frame = 0;
    }
    state.velocity = 0;
    state.span = state.targetSpan || state.span;
    state.targetSpan = state.span;
    state.baseSpan = state.span;
    state.distance = 0;
    state.kind = null;
    state.active = false;
    state.lastFrame = 0;
    const year = yearForMs(state.center);
    if (containerRef.current) delete containerRef.current.dataset['gesture'];
    writeWindow(state.center, state.span);
    publishFrame(state.center, state.span, 'user');
    callbacksRef.current.onGestureActivity?.(false);
    callbacksRef.current.onSettle?.(year);
  }, [publishFrame, writeWindow]);

  /**
   * Boucle unique : geste (cinématique) ou programme (commande externe).
   * Elle écrit la fenêtre, publie la frame à la rAF et n'appelle le store
   * qu'à l'atterrissage.
   */
  const runLoop = useCallback(() => {
    const state = motionRef.current;
    const program = programRef.current;
    const timeline = timelineRef.current;
    if (!timeline) return;
    const step = (now: number) => {
      let center: number;
      let span: number;
      let active: boolean;
      let phase: 'user' | 'program';

      if (program.active) {
        const motion = advanceProgram(program, now);
        // La cinématique du geste suit l'état animé : un doigt qui interrompt
        // le programme repart exactement d'où l'animation se trouve.
        state.center = motion.center;
        state.span = motion.span;
        state.targetSpan = motion.span;
        state.baseSpan = motion.span;
        state.lastFrame = now;
        state.seeded = true;
        // Une translation programmée n'a pas de vitesse de geste : la carte
        // vise l'année courante, sans avance.
        state.velocity = 0;
        center = motion.center;
        span = motion.span;
        active = motion.active;
        phase = 'program';
        if (!active) state.lastFrame = 0;
      } else {
        const motion = advanceMotion(state, now);
        center = motion.center;
        span = motion.span;
        active = motion.active;
        phase = 'user';
      }

      const held = pointerRef.current !== null || touchRef.current !== null;
      callbacksRef.current.onGestureActivity?.(active || held);
      publishFrame(center, span, phase, state.velocity);
      callbacksRef.current.onHaptic?.(yearForMs(center), span / YEAR_MS, precisionRef.current);

      // vis-timeline redessine son canvas à chaque setWindow : 30 Hz suffisent,
      // le badge et les graduations restent à la rAF.
      if (now - lastWindowCommitRef.current >= (active ? 30 : 0) || !active) {
        writeWindow(center, span);
        lastWindowCommitRef.current = now;
      }

      if (!active) {
        if (containerRef.current) delete containerRef.current.dataset['gesture'];
        const year = yearForMs(center);
        state.frame = 0;
        callbacksRef.current.onGestureActivity?.(false);
        callbacksRef.current.onSettle?.(year);
      } else {
        state.frame = requestAnimationFrame(step);
      }
    };
    if (!state.frame) {
      state.lastFrame = 0;
      state.frame = requestAnimationFrame(step);
    }
  }, [publishFrame, writeWindow]);

  /** Un geste interrompt un programme : il repart de l'état animé, sans saut. */
  const cancelProgramForInput = useCallback(() => {
    const program = programRef.current;
    if (!program.active) return;
    const state = motionRef.current;
    cancelProgram(program, state.center, state.span);
  }, []);

  /** Applique une entrée au modèle et publie la fenêtre résultante. */
  const applyInput = useCallback((deltaPx: number, kind: 'wheel' | 'drag', width: number, clientX: number, fine = false) => {
    const timeline = timelineRef.current;
    const container = containerRef.current;
    if (!timeline || !container) return;
    cancelProgramForInput();
    const windowRange = timeline.getWindow();
    const rect = container.getBoundingClientRect();
    const anchorOffset = rect.width > 0 ? (clientX - rect.left) / rect.width - 0.5 : 0;
    const result = applyGestureInput(motionRef.current, {
      deltaPx,
      centerMs: (windowRange.start.getTime() + windowRange.end.getTime()) / 2,
      spanMs: windowRange.end.getTime() - windowRange.start.getTime(),
      width,
      now: performance.now(),
      kind,
      // Le zoom est ancré sur le trait, jamais sous le curseur : un geste de
      // zoom ne doit pas déplacer l'année choisie.
      anchorOffset: kind === 'wheel' ? 0 : anchorOffset,
      fine,
    });

    // Mouvement réduit : translation immédiate à la cible, sans inertie ni zoom animé.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const state = motionRef.current;
      state.velocity = 0;
      state.span = result.targetSpan;
      state.targetSpan = result.targetSpan;
      state.baseSpan = result.targetSpan;
      result.span = result.targetSpan;
    }

    // Marquer le geste avant toute écriture : le gel de carte lit ce drapeau.
    callbacksRef.current.onGestureActivity?.(true);
    writeWindow(result.center, result.span);
    publishFrame(result.center, result.span, 'user', motionRef.current.velocity);
    callbacksRef.current.onHaptic?.(yearForMs(result.center), result.span / YEAR_MS, fine);
    runLoop();
    window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(finishMotion, DRAG_GESTURE_GAP_MS + 300);
  }, [cancelProgramForInput, finishMotion, publishFrame, runLoop, writeWindow]);

  /**
   * Capture native : vis-timeline arrête la propagation des pointerdown sur ses
   * éléments personnalisés (notamment le libellé de l'année). Sans capture, un
   * glisser commencé sur le libellé ne déplace pas la timeline.
   */
  const handlePointerDown = useCallback((event: PointerEvent) => {
    if (!manualPan || event.pointerType === 'touch') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const container = containerRef.current;
    if (!container) return;
    const state = motionRef.current;
    cancelProgramForInput();
    if (state.frame) {
      cancelAnimationFrame(state.frame);
      state.frame = 0;
    }
    state.velocity = 0;
    state.active = false;
    state.kind = null;
    state.targetSpan = state.span;
    state.baseSpan = state.span;
    pointerRef.current = {
      id: event.pointerId,
      x: event.clientX,
      width: Math.max(container.getBoundingClientRect().width, 1),
    };
    try {
      container.setPointerCapture(event.pointerId);
    } catch {
      // Les événements synthétiques de test n'ont pas de capture active.
    }
  }, [cancelProgramForInput, manualPan]);

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const pointer = pointerRef.current;
    if (pointer?.id !== event.pointerId) return;
    const deltaPx = event.clientX - pointer.x;
    pointer.x = event.clientX;
    if (Math.abs(deltaPx) < 1) return;
    applyInput(deltaPx, 'drag', pointer.width, event.clientX, event.shiftKey || event.metaKey || precisionRef.current);
  }, [applyInput]);

  const handlePointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const pointer = pointerRef.current;
    if (pointer?.id !== event.pointerId) return;
    // Le dernier pointermove peut être coalescé avec le pointerup : on applique
    // le delta restant avant de fermer le geste.
    const remaining = event.clientX - pointer.x;
    if (Math.abs(remaining) >= 1) applyInput(remaining, 'drag', pointer.width, event.clientX);
    const moved = Math.abs(pointer.x - event.clientX) > 2;
    pointerRef.current = null;
    if (containerRef.current?.hasPointerCapture(event.pointerId)) {
      containerRef.current.releasePointerCapture(event.pointerId);
    }
    if (moved) onPanEnd?.();
    // Le relâchement clôt le geste tout de suite : le dernier setWindow
    // n'attend pas la fin de l'inertie.
    finishMotion();
  }, [applyInput, finishMotion, onPanEnd]);

  const handleTouchStart = useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    if (!manualPan || event.touches.length !== 1) return;
    const container = containerRef.current;
    if (!container) return;
    const touch = event.touches[0];
    if (!touch) return;
    cancelProgramForInput();
    touchRef.current = {
      identifier: touch.identifier,
      x: touch.clientX,
      initialX: touch.clientX,
      width: Math.max(container.getBoundingClientRect().width, 1),
    };
    window.clearTimeout(precisionTimerRef.current);
    precisionTimerRef.current = window.setTimeout(() => {
      const current = touchRef.current;
      if (current && Math.abs(current.x - current.initialX) > 4) return;
      precisionRef.current = true;
      container.dataset['precision'] = 'on';
      if (typeof navigator.vibrate === 'function') navigator.vibrate(8);
    }, 300);
  }, [cancelProgramForInput, manualPan]);

  const handleTouchMove = useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    const pointer = touchRef.current;
    if (!pointer) return;
    const touch = findTouch(event.touches, pointer.identifier);
    if (!touch) return;
    const deltaPx = touch.clientX - pointer.x;
    pointer.x = touch.clientX;
    window.clearTimeout(precisionTimerRef.current);
    // Si l'appui long a été déclenché par un ralentissement du main thread
    // alors que le doigt bougeait, on annule dès le premier mouvement franc.
    if (precisionRef.current && Math.abs(touch.clientX - pointer.initialX) > 4) {
      precisionRef.current = false;
      if (containerRef.current) delete containerRef.current.dataset['precision'];
    }
    if (Math.abs(deltaPx) < 1) return;
    applyInput(deltaPx, 'drag', pointer.width, touch.clientX, precisionRef.current);
  }, [applyInput]);

  const handleTouchEnd = useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    const pointer = touchRef.current;
    if (!pointer) return;
    const touch = findTouch(event.changedTouches, pointer.identifier);
    if (touch) {
      const remaining = touch.clientX - pointer.x;
      if (Math.abs(remaining) >= 1) applyInput(remaining, 'drag', pointer.width, touch.clientX, precisionRef.current);
    }
    const moved = Boolean(touch && Math.abs(pointer.x - touch.clientX) > 2);
    touchRef.current = null;
    window.clearTimeout(precisionTimerRef.current);
    precisionRef.current = false;
    if (containerRef.current) delete containerRef.current.dataset['precision'];
    if (moved) onPanEnd?.();
    finishMotion();
  }, [applyInput, finishMotion, onPanEnd]);

  /** Pavé tactile et molette : la vitesse pilote la date et le zoom. */
  const handleWheel = useCallback((event: WheelEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const container = containerRef.current;
    const timeline = timelineRef.current;
    if (!container || !timeline) return;
    const width = container.getBoundingClientRect().width;

    // Ctrl/⌘ + molette : zoom explicite et réversible, ancré sur le trait.
    if (event.ctrlKey || event.metaKey) {
      const { center, span } = geometry();
      const nextSpan = clamp(span * Math.exp(event.deltaY * 0.0015), MIN_SPAN_MS, MAX_SPAN_MS);
      if (Math.abs(nextSpan - span) < 1) return;
      startProgram(programRef.current, {
        fromCenter: center,
        toCenter: center,
        fromSpan: span,
        toSpan: nextSpan,
        width,
        now: performance.now(),
        duration: PROGRAM_ZOOM_MS,
      });
      callbacksRef.current.onGestureActivity?.(true);
      runLoop();
      return;
    }

    const rawDelta = event.deltaX !== 0 ? event.deltaX : event.deltaY;
    const deltaPx = normalizeWheelDelta(rawDelta, event.deltaMode, width);
    if (deltaPx === 0) return;
    applyInput(deltaPx, 'wheel', width, event.clientX, event.shiftKey);
  }, [applyInput, geometry, runLoop]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return undefined;
    const updateWidth = () => {
      widthRef.current = Math.max(element.getBoundingClientRect().width, 1);
    };
    updateWidth();
    // jsdom (tests) n'implémente pas ResizeObserver : la largeur reste celle
    // mesurée au montage, suffisante pour les tests unitaires.
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return undefined;
    element.addEventListener('wheel', handleWheel, { passive: false, capture: true });
    element.addEventListener('pointerdown', handlePointerDown, { capture: true });
    const onVisibilityChange = () => {
      const state = motionRef.current;
      if (document.hidden) {
        cancelAnimationFrame(state.frame);
        state.frame = 0;
      } else if (state.targetSpan > 0 || programRef.current.active) {
        runLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      element.removeEventListener('wheel', handleWheel, { capture: true });
      element.removeEventListener('pointerdown', handlePointerDown, { capture: true });
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearTimeout(settleTimerRef.current);
      window.clearTimeout(precisionTimerRef.current);
    };
  }, [handlePointerDown, handleWheel, runLoop]);

  /** Anime la fenêtre pour amener une année sous le trait. */
  const programTo = useCallback((year: number, opts?: { spanYears?: number; animate?: boolean }) => {
    const timeline = timelineRef.current;
    if (!timeline) return;
    const state = motionRef.current;
    const { center, span } = geometry();
    const targetSpan = opts?.spanYears !== undefined
      ? clamp(opts.spanYears * YEAR_MS, MIN_SPAN_MS, MAX_SPAN_MS)
      : span;
    const targetCenter = clampCenterForSpan(msForYear(clamp(Math.round(year), MIN_YEAR, MAX_YEAR)), targetSpan);

    // Commande instantanée : aucune animation, aucun gel de carte (autoplay).
    if (opts?.animate === false) {
      if (state.frame) {
        cancelAnimationFrame(state.frame);
        state.frame = 0;
      }
      resetGestureToWindow(state, targetCenter, targetSpan);
      cancelProgram(programRef.current, targetCenter, targetSpan);
      writeWindow(targetCenter, targetSpan);
      publishFrame(targetCenter, targetSpan, 'program');
      callbacksRef.current.onGestureActivity?.(false);
      callbacksRef.current.onSettle?.(yearForMs(targetCenter));
      return;
    }

    startProgram(programRef.current, {
      fromCenter: center,
      toCenter: targetCenter,
      fromSpan: span,
      toSpan: targetSpan,
      width: containerRef.current?.getBoundingClientRect().width ?? 1,
      now: performance.now(),
    });
    callbacksRef.current.onGestureActivity?.(true);
    runLoop();
  }, [geometry, publishFrame, runLoop, writeWindow]);

  /** Zoome autour du trait : le centre, donc l'année, ne bouge pas. */
  const zoomBy = useCallback((factor: number) => {
    const { center, span } = geometry();
    const targetSpan = clamp(span * factor, MIN_SPAN_MS, MAX_SPAN_MS);
    if (Math.abs(targetSpan - span) < 1) return;
    startProgram(programRef.current, {
      fromCenter: center,
      toCenter: center,
      fromSpan: span,
      toSpan: targetSpan,
      width: containerRef.current?.getBoundingClientRect().width ?? 1,
      now: performance.now(),
      duration: PROGRAM_ZOOM_MS,
    });
    callbacksRef.current.onGestureActivity?.(true);
    runLoop();
  }, [geometry, runLoop]);

  useImperativeHandle(ref, () => ({
    programTo,
    zoomBy,
    setWindow: (start: Date, end: Date) => {
      const center = (start.getTime() + end.getTime()) / 2;
      const span = end.getTime() - start.getTime();
      resetGestureToWindow(motionRef.current, center, span);
      cancelProgram(programRef.current, center, span);
      writeWindow(center, span);
      publishFrame(center, span, 'program');
    },
    setSelection: (ids: string[]) => timelineRef.current?.setSelection(ids),
    getWindow: () => timelineRef.current?.getWindow() ?? { start: new Date(), end: new Date() },
    getCenterYear: () => yearForMs(geometry().center),
    getTargetYear: () => {
      const program = programRef.current;
      if (program.active) return yearForMs(program.toCenter);
      return yearForMs(geometry().center);
    },
    fit: () => {
      const state = motionRef.current;
      state.seeded = false;
      timelineRef.current?.fit();
    },
    moveTo: (time: Date) => programTo(time.getUTCFullYear()),
    zoomIn: (percentage: number) => zoomBy(1 - percentage),
    zoomOut: (percentage: number) => zoomBy(1 + percentage),
    setOptions: (options: TimelineOptions) => timelineRef.current?.setOptions(options),
  }), [geometry, programTo, publishFrame, writeWindow, zoomBy]);

  useEffect(() => {
    if (!containerRef.current) return;
    itemsDataSetRef.current = new DataSet<TimelineItem>();
    groupsDataSetRef.current = new DataSet<TimelineGroup>();
    const timeline = new VisTimeline(containerRef.current, itemsDataSetRef.current, groupsDataSetRef.current, options);
    timelineRef.current = timeline;
    const applyInitialWindow = () => {
      if (initialStart && initialEnd) {
        const start = new Date(initialStart);
        const end = new Date(initialEnd);
        const center = (start.getTime() + end.getTime()) / 2;
        const span = Math.max(end.getTime() - start.getTime(), MIN_SPAN_MS);
        resetGestureToWindow(motionRef.current, center, span);
        timeline.setWindow(start, end, { animation: false });
        publishFrame(center, span, 'program');
        // La frise est posée : on atterrit tout de suite, pour que la surcouche
        // repasse en DOM et que l'axe corresponde à l'année affichée.
        callbacksRef.current.onSettle?.(yearForMs(center));
      }
      callbacksRef.current.onInitialWindowApplied?.();
    };
    const initialWindowTimer = window.setTimeout(applyInitialWindow, 0);
    // Store references so off() uses the same function objects as on()
    const handleClickHandler = handleClick;
    const handleMouseMoveHandler = handleMouseMove;
    timeline.on('click', handleClickHandler);
    timeline.on('mouseMove', handleMouseMoveHandler);
    const customTimeIds = customTimeIdsRef.current;
    const motion = motionRef.current;
    return () => {
      window.clearTimeout(initialWindowTimer);
      timeline.off('click', handleClickHandler);
      timeline.off('mouseMove', handleMouseMoveHandler);
      cancelAnimationFrame(motion.frame);
      motion.frame = 0;
      timeline.destroy();
      timelineRef.current = null;
      itemsDataSetRef.current = null;
      groupsDataSetRef.current = null;
      customTimeIds.clear();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- vis-timeline instance created once on mount; options/callbacks are read via refs or stable references
  }, []);

  useEffect(() => {
    if (!itemsDataSetRef.current) return;
    itemsDataSetRef.current.clear();
    const processedItems = items.map((item) => ({
      ...item,
      className: item.className ? `${item.className} ${EPIC_ITEM_CLASS}` : EPIC_ITEM_CLASS,
      type: item.type ?? (item.end ? 'range' : 'point'),
    }));
    if (processedItems.length > 0) {
      itemsDataSetRef.current.add(processedItems);
    }
  }, [items]);

  useEffect(() => {
    if (!groupsDataSetRef.current) return;
    groupsDataSetRef.current.clear();
    if (groups.length > 0) groupsDataSetRef.current.add(groups);
  }, [groups]);

  useEffect(() => {
    if (!timelineRef.current) return;
    const timeline = timelineRef.current;
    const currentIds = customTimeIdsRef.current;
    Object.entries(customTimes).forEach(([id, time]) => {
      const timeValue = typeof time === 'string' ? new Date(time) : time;
      if (currentIds.has(id)) {
        try { timeline.setCustomTime(timeValue, id); } catch { /* ignore */ }
      } else {
        try { timeline.addCustomTime(timeValue, id); currentIds.add(id); } catch { /* ignore */ }
      }
    });
  }, [customTimes]);

  useEffect(() => {
    if (!timelineRef.current) return;
    timelineRef.current.setOptions(options);
  }, [options]);

  const containerClassName = className ? `${styles['container'] ?? ''} ${className}` : (styles['container'] ?? '');
  return (
    <div
      ref={containerRef}
      className={containerClassName}
      data-testid="vis-timeline"
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    />
  );
}

export const VisTimelineWrapper = forwardRef(VisTimelineWrapperComponent);
export default VisTimelineWrapper;
