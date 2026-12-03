/**
 * Timeline Component
 *
 * Barre de navigation temporelle fixée en bas du viewport.
 *
 * **Invariant central : le trait rouge est immobile.** C'est une règle CSS à
 * 50 %, pas un marqueur vis : l'année sous le trait est, par construction, le
 * centre de la fenêtre. Un changement d'année externe (clic, dialogue, URL,
 * épopée, autoplay) **anime la fenêtre** — le contenu défile sous le trait.
 *
 * vis-timeline est un pur afficheur : il ne renvoie jamais de position, donc
 * le chargement des données ne peut pas déplacer la frise.
 *
 * Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 6.2, 6.4, 6.5
 */

import type React from 'react';
import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTimelineStore, fetchEpicCoordinates } from '../../../stores/timelineStore';
import type { EpicItem } from '../../../stores/timelineStore';
import { useUIStore } from '../../../stores/uiStore';
import { useMapStore } from '../../../stores/mapStore';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { clampYear, formatYearForDisplay, MAX_YEAR, MIN_YEAR } from '../../../utils/yearUtils';
import { MIN_VIEW_YEAR, MAX_VIEW_YEAR } from '../VisTimelineWrapper/kinematics';
import { hapticDetents } from '../VisTimelineWrapper/haptics';
import { publishTimelineFrame } from '../../../features/timeline/timelineSignal';
import { YearDialog } from '../YearDialog/YearDialog';
import TimelineOverlay, { type TimelineOverlayHandle } from '../TimelineOverlay/TimelineOverlay';
import { AutoplayMenu } from '../AutoplayMenu/AutoplayMenu';
import { ChangeTicks } from './ChangeTicks';
import { EpicSearchAutocomplete } from '../EpicSearchAutocomplete/EpicSearchAutocomplete';
import { VisTimelineWrapper, type TimelineItem, type TimelineGroup, type TimelineFrame, type TimelineOptions, type VisTimelineRef, type TimelineClickEvent } from '../VisTimelineWrapper/VisTimelineWrapper';
import styles from './Timeline.module.css';

/**
 * Timeline groups configuration - matches production MapTimeline.js
 */
const TIMELINE_GROUPS: TimelineGroup[] = [{
  id: 1,
  content: '',
  className: 'timelineGroup_epics',
}];

/**
 * Timeline component props
 */
export interface TimelineProps {
  /** Epic items to display on the timeline */
  epicItems?: EpicItem[];
  /** Callback when an epic is selected */
  onEpicSelect?: (epic: EpicItem) => void;
  /** Additional CSS class name */
  className?: string;
}

/**
 * Timeline heights in pixels
 */
export const TIMELINE_HEIGHT_COLLAPSED = 110;
export const TIMELINE_HEIGHT_EXPANDED = 280;
export const TIMELINE_HEIGHT_COLLAPSED_MOBILE = 64;
export const TIMELINE_HEIGHT_EXPANDED_MOBILE = 220;

/**
 * Color dot HTML for each epic type — used as a visual category indicator.
 */
const TYPE_DOT_COLORS: Record<string, string> = {
  ew: '#e74c3c',  // war — red
  ee: '#2ecc71',  // empire — green
  ei: '#f39c12',  // discovery — orange
  ps: '#3498db',  // person — blue
  ec: '#f39c12',  // culture — orange
  ebio: '#2ecc71', // biography — green
  eb: '#e74c3c',  // battle — red
};

/**
 * Timeline Component
 *
 * @param props - Timeline component props
 * @returns Timeline React component
 */
export const Timeline: React.FC<TimelineProps> = ({
  epicItems: _epicItems,
  onEpicSelect,
  className,
}) => {
  const {
    selectedYear,
    isExpanded,
    isAutoplayActive,
    isAutoplayMenuOpen,
    isSearchOpen,
    isYearDialogOpen,
    autoplayConfig,
    setAutoplayConfig,
    startAutoplay,
    setNotDefaultView,
    toggleYearDialog,
    getFilteredEpicItems,
    epicItems, // Subscribe to epicItems to trigger re-render when loaded
    epicFilters, // Subscribe to epicFilters to trigger re-render when filters change
    centerOnYearRequest,
    clearCenterOnYearRequest,
  } = useTimelineStore();

  // Get right drawer state to shift timeline away from it
  const rightDrawerOpen = useUIStore((state) => state.rightDrawerOpen);
  // Get openRightDrawer from uiStore for epic click handling
  // Requirements: 6.3
  const openRightDrawer = useUIStore((state) => state.openRightDrawer);

  const timelineRef = useRef<VisTimelineRef>(null);
  const playheadRef = useRef<HTMLButtonElement>(null);
  const overlayRef = useRef<TimelineOverlayHandle>(null);
  const isMobile = useIsMobile();
  const suppressClickRef = useRef(false);
  const detentTimerRef = useRef(0);
  /** Largeur de fenêtre de la dernière frame, en années. */
  const lastSpanRef = useRef(500);



  // Le texte du trait n'est jamais réécrit par React : React le remettrait à
  // une valeur vieille de 250 ms à chaque rendu. Il est piloté à la rAF.
  const [initialLabel] = useState(() => formatYearForDisplay(useTimelineStore.getState().selectedYear));
  const [initialAria] = useState(() => `Choisir l’année ${initialLabel}`);

  // Zoom hint visibility — shown briefly on first render
  const [showZoomHint, setShowZoomHint] = useState(true);
  const [overlayRange, setOverlayRange] = useState<{ start: number; end: number } | null>(() => ({
    start: selectedYear - 250,
    end: selectedYear + 250,
  }));

  useEffect(() => {
    const timer = setTimeout(() => setShowZoomHint(false), 6000);
    return () => clearTimeout(timer);
  }, []);

  const closeAutoplayMenu = useCallback(() => {
    useTimelineStore.setState({ isAutoplayMenuOpen: false });
  }, []);

  const getDotHtml = useCallback((subtype: string): string => {
    const color = TYPE_DOT_COLORS[subtype] ?? 'rgba(180,180,180,0.6)';
    return `<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${color};margin-right:4px;flex-shrink:0;vertical-align:middle"></span>`;
  }, []);

  /**
   * Get tooltip HTML for epic item based on subtype
   * Matches production Map.js epic item title formatting
   */
  const getEpicTooltipHtml = useCallback((epic: EpicItem): string => {
    const startYear = epic.start.getFullYear();
    const endYear = epic.end.getFullYear();
    const title = epic.content;

    switch (epic.subtype) {
      case 'ew': // War - show year range
        return `<img class="tsTicks warIcon timelineTooltipIcon" src="/images/transparent.png" alt="" /><span style="padding-left: 20px">${String(startYear)}-${String(endYear)} </span>: <b>${title}</b>`;
      case 'ei': // Discovery
        return `<img class="tsTicks discoveryIcon timelineTooltipIcon" src="/images/transparent.png" alt="" /><span style="padding-left: 20px">${String(startYear)}</span>: <b>${title}</b>`;
      case 'ps': // Person
        return `<img class="tsTicks esIcon timelineTooltipIcon" src="/images/transparent.png" alt="" /><span style="padding-left: 20px">${String(startYear)}</span>: <b>${title}</b>`;
      default:
        return `<b>${title}</b> (${String(startYear)})`;
    }
  }, []);

  /**
   * Transform EpicItem to TimelineItem format
   * Requirements: 6.2, 6.4, 6.5
   */
  const transformEpicToTimelineItem = useCallback((epic: EpicItem, _index: number): TimelineItem => {
    const dot = getDotHtml(epic.subtype);
    const contentHtml = `<div class="warContainer">${dot}${epic.content}</div>`;

    return {
      id: epic.id,
      content: contentHtml,
      start: epic.start,
      end: epic.end,
      group: epic.group,
      type: 'range',
      className: epic.className ?? `timelineItem_${epic.subtype}`,
      title: getEpicTooltipHtml(epic),
    };
  }, [getDotHtml, getEpicTooltipHtml]);

  /**
   * Get filtered epic items and transform to TimelineItem format
   * Requirements: 6.2, 6.4, 6.5
   */
  const timelineItems = useMemo((): TimelineItem[] => {
    const filteredEpics = getFilteredEpicItems();
    return filteredEpics.map((epic, index) => transformEpicToTimelineItem(epic, index));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- epicItems and epicFilters trigger recompute when store data changes; getFilteredEpicItems reads them internally
  }, [getFilteredEpicItems, transformEpicToTimelineItem, epicItems, epicFilters]);

  /**
   * Fenêtre initiale de la frise. Elle est recalculée à chaque rendu à partir
   * de l'état courant : si le composant est remonté (changement de format
   * mobile ↔ desktop), la frise repart de l'année et du zoom en cours, jamais
   * de la valeur du premier montage.
   */
  const initialSpanYears = overlayRange ? overlayRange.end - overlayRange.start : 500;
  const initialStart = (() => {
    const d = new Date(0);
    d.setUTCFullYear(Math.round(selectedYear - initialSpanYears / 2), 0, 1);
    return d.toISOString();
  })();
  const initialEnd = (() => {
    const d = new Date(0);
    d.setUTCFullYear(Math.round(selectedYear + initialSpanYears / 2), 0, 1);
    return d.toISOString();
  })();

  /**
   * Timeline options configuration
   *
   * Les bornes sont **statiques** : la marge vaut une demi-fenêtre maximale,
   * donc chaque année de [-2000, 2000] reste centrable à n'importe quel zoom.
   * Plus aucun `setOptions` pendant l'usage, donc plus de reflow en geste.
   */
  const timelineOptions = useMemo((): TimelineOptions => ({
    width: '100%',
    height: isExpanded
      ? isMobile
        ? TIMELINE_HEIGHT_EXPANDED_MOBILE
        : TIMELINE_HEIGHT_EXPANDED
      : isMobile
        ? TIMELINE_HEIGHT_COLLAPSED_MOBILE
        : TIMELINE_HEIGHT_COLLAPSED,
    min: new Date(new Date(0).setUTCFullYear(MIN_VIEW_YEAR, 0, 1)).toISOString(),
    max: new Date(new Date(0).setUTCFullYear(MAX_VIEW_YEAR, 0, 1)).toISOString(),
    zoomMin: 315360000000,
    stack: isExpanded,
    showCurrentTime: false,
    editable: false,
    showMajorLabels: false,
    showMinorLabels: false,
    horizontalScroll: true,
    zoomable: true,
    // Le déplacement est entièrement piloté par notre cinématique (molette,
    // souris, tactile) : le pan natif de vis-timeline doublerait le geste.
    moveable: false,
    timeAxis: { scale: 'year', step: 100 },
  }), [isExpanded, isMobile]);

  /** Commande unique : anime la fenêtre pour amener `year` sous le trait. */
  const commandYear = useCallback((year: number, options?: { spanYears?: number; animate?: boolean }) => {
    timelineRef.current?.programTo(clampYear(year), options);
  }, []);

  /**
   * Handle epic item click
   * Requirements: 6.3
   * Opens the right drawer with the epic's Wikipedia article
   * Frames the epic's date range and flies the map to its locations
   */
  const handleEpicClick = useCallback((event: TimelineClickEvent) => {
    if (suppressClickRef.current) return;
    if (!event.item) return;
    const filteredEpics = getFilteredEpicItems();
    const clickedEpic = filteredEpics.find(epic => epic.id === event.item);
    if (!clickedEpic) return;

    if (onEpicSelect) onEpicSelect(clickedEpic);

    // Cadre l'épopée : le trait marque le milieu de sa durée.
    const startYear = clickedEpic.start.getFullYear();
    const endYear = clickedEpic.end.getFullYear();
    const duration = Math.max(1, endYear - startYear);
    const padding = Math.max(50, Math.round(duration * 0.2));
    commandYear((startYear + endYear) / 2, { spanYears: duration + 2 * padding });

    setTimeout(() => {
      timelineRef.current?.setSelection([String(event.item)]);
    }, 550);

    setNotDefaultView();

    // Fetch epic linked content and fly map to show coordinates
    void fetchEpicCoordinates(clickedEpic.id).then((coordinates) => {
      if (coordinates.length > 0) {
        const lngs = coordinates.map(c => c[0]);
        const lats = coordinates.map(c => c[1]);
        const minLng = Math.min(...lngs);
        const maxLng = Math.max(...lngs);
        const minLat = Math.min(...lats);
        const maxLat = Math.max(...lats);

        const centerLng = (minLng + maxLng) / 2;
        const centerLat = (minLat + maxLat) / 2;

        // World is 360° wide. Viewport is ~1400px. Tile is 256px at zoom 0.
        const lngSpread = Math.max(maxLng - minLng, 0.1);
        const latSpread = Math.max(maxLat - minLat, 0.1);
        const zoomLng = Math.log2(360 / lngSpread) - Math.log2(1400 / 256);
        const zoomLat = Math.log2(180 / latSpread) - Math.log2(900 / 256);
        let zoom = Math.min(zoomLng, zoomLat) - 0.5; // -0.5 for padding
        zoom = Math.max(2, Math.min(7, zoom));

        const { flyTo } = useMapStore.getState();
        flyTo({ latitude: centerLat, longitude: centerLng, zoom, duration: 2000 });
      }
    });

    if (clickedEpic.wiki) {
      openRightDrawer({
        type: 'epic',
        epicId: clickedEpic.id,
        epicName: clickedEpic.content,
        wikiUrl: clickedEpic.wiki,
      });
    }
  }, [commandYear, getFilteredEpicItems, onEpicSelect, openRightDrawer, setNotDefaultView]);

  /** Clic sur le fond : l'année cliquée vient sous le trait. */
  const handleTimelineClick = useCallback((event: TimelineClickEvent) => {
    if (suppressClickRef.current) return;
    if (event.item) return;
    commandYear(event.time.getUTCFullYear());
    setNotDefaultView();
  }, [commandYear, setNotDefaultView]);

  useEffect(() => {
    if (centerOnYearRequest === null) return;
    commandYear(centerOnYearRequest);
    clearCenterOnYearRequest();
  }, [commandYear, centerOnYearRequest, clearCenterOnYearRequest]);

  const handleYearDialogClose = useCallback(() => {
    useTimelineStore.setState({ isYearDialogOpen: false });
  }, []);

  const handleYearDialogSubmit = useCallback((year: number) => {
    commandYear(year);
    useTimelineStore.setState({ isYearDialogOpen: false });
    setNotDefaultView();
  }, [commandYear, setNotDefaultView]);

  const zoomBy = useCallback((factor: number) => {
    timelineRef.current?.zoomBy(factor);
  }, []);

  const stepYear = useCallback((delta: number) => {
    // La cible du programme en cours sert de base : cinq appuis rapides
    // avancent de cinq ans, même si l'animation précédente n'est pas finie.
    const current = timelineRef.current?.getTargetYear() ?? selectedYear;
    // Un pas court se ressent comme un cran de molette : il doit être
    // instantané. Au-delà, l'animation garde son sens (on voit où l'on va).
    const instant = Math.abs(delta) <= 2;
    commandYear(clampYear(current + delta), instant ? { animate: false } : undefined);
    setNotDefaultView();
  }, [commandYear, selectedYear, setNotDefaultView]);

  const handleTimelineKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    // Les flèches doivent marcher même quand le focus est sur un élément
    // interne (frise vis, badge d'année), sauf dans un champ de saisie.
    const target = event.target as HTMLElement;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      stepYear(event.shiftKey ? -10 : -1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      stepYear(event.shiftKey ? 10 : 1);
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoomBy(1 / 1.5);
    } else if (event.key === '-') {
      event.preventDefault();
      zoomBy(1.5);
    } else if (event.key === 'Home') {
      event.preventDefault();
      commandYear(MIN_YEAR);
      setNotDefaultView();
    } else if (event.key === 'End') {
      event.preventDefault();
      commandYear(MAX_YEAR);
      setNotDefaultView();
    }
  }, [commandYear, setNotDefaultView, stepYear, zoomBy]);

  const pulseDetent = useCallback(() => {
    const target = playheadRef.current;
    if (!target) return;
    target.classList.remove('timeline-detent-pulse');
    void target.getBoundingClientRect();
    target.classList.add('timeline-detent-pulse');
    window.clearTimeout(detentTimerRef.current);
    detentTimerRef.current = window.setTimeout(() => {
      target.classList.remove('timeline-detent-pulse');
    }, 180);
  }, []);

  useEffect(() => () => window.clearTimeout(detentTimerRef.current), []);

  const handleYearClick = useCallback(() => {
    toggleYearDialog();
  }, [toggleYearDialog]);

  const handleAutoplayMenuClose = useCallback(() => {
    closeAutoplayMenu();
  }, [closeAutoplayMenu]);

  const handleEpicSearchClose = useCallback(() => {
    useTimelineStore.setState({ isSearchOpen: false });
  }, []);

  const handleEpicSearchSelect = useCallback((epic: EpicItem, startYear: number, endYear: number) => {
    const span = Math.max(60, endYear - startYear + 80);
    commandYear((startYear + endYear) / 2, { spanYears: span });
    useTimelineStore.setState({ isSearchOpen: false });
    setNotDefaultView();
    if (onEpicSelect) onEpicSelect(epic);
  }, [commandYear, setNotDefaultView, onEpicSelect]);

  const handleAutoplayStart = useCallback(() => {
    startAutoplay();
    closeAutoplayMenu();
  }, [startAutoplay, closeAutoplayMenu]);

  /**
   * Frame de la frise : le trait et les graduations sont peints à la rAF, sans
   * rendu React. L'intention part sur le canal de la frise ; le store n'est
   * écrit qu'à l'atterrissage, donc aucun composant ne se re-rend pendant le
   * geste.
   */
  const handleFrame = useCallback((frame: TimelineFrame) => {
    const { year, spanYears, phase } = frame;
    lastSpanRef.current = spanYears;
    if (playheadRef.current) playheadRef.current.textContent = formatYearForDisplay(year);
    overlayRef.current?.draw(year - spanYears / 2, year + spanYears / 2);
    if (phase === 'program') overlayRef.current?.setGesture(true);
    publishTimelineFrame({
      center: year,
      span: spanYears,
      velocity: frame.velocityYearsPerSecond,
      width: frame.width,
      phase,
    });
  }, []);

  /** Atterrissage : année exacte, une seule écriture, remise en DOM de la frise. */
  const handleSettle = useCallback((year: number) => {
    const span = lastSpanRef.current;
    publishTimelineFrame({ center: year, span, velocity: 0, phase: 'idle' });
    setOverlayRange({ start: year - span / 2, end: year + span / 2 });
    overlayRef.current?.setGesture(false);
    const store = useTimelineStore.getState();
    if (year !== store.selectedYear) store.setYear(year);
    store.setNotDefaultView();
    useMapStore.getState().flushGestureMarkers();
    if (playheadRef.current) {
      playheadRef.current.setAttribute('aria-label', `Choisir l’année ${formatYearForDisplay(year)}`);
    }
  }, []);

  const handleGestureActivity = useCallback((active: boolean) => {
    useTimelineStore.getState().setGestureActive(active);
    overlayRef.current?.setGesture(active);
  }, []);

  const handleHaptic = useCallback((year: number, spanYears: number, fine: boolean) => {
    const detent = hapticDetents.update(year, spanYears, fine, useUIStore.getState().hapticsMode);
    if (detent) pulseDetent();
  }, [pulseDetent]);

  // Autoplay : chaque cran est une commande instantanée, sans animation ni gel.
  useEffect(() => {
    if (!isAutoplayActive) return;
    if (useTimelineStore.getState().isGestureActive) return;
    timelineRef.current?.programTo(selectedYear, { animate: false });
  }, [isAutoplayActive, selectedYear]);

  // Create portal container for timeline
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);

  useEffect(() => {
    // Create a container for the timeline portal
    let container = document.getElementById('timeline-portal');
    if (!container) {
      container = document.createElement('div');
      container.id = 'timeline-portal';
      container.style.position = 'relative';
      container.style.zIndex = '350';
      document.body.appendChild(container);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPortalContainer(container);

    return () => {
      // Don't remove the container on unmount as it may be reused
    };
  }, []);

  // Determine the current height based on expanded state
  const currentHeight = isExpanded
    ? isMobile
      ? TIMELINE_HEIGHT_EXPANDED_MOBILE
      : TIMELINE_HEIGHT_EXPANDED
    : isMobile
      ? TIMELINE_HEIGHT_COLLAPSED_MOBILE
      : TIMELINE_HEIGHT_COLLAPSED;

  useEffect(() => {
    if (portalContainer) {
      portalContainer.style.setProperty('--timeline-current-height', `${String(currentHeight)}px`);
    }
  }, [currentHeight, portalContainer]);

  // Build class names safely
  const timelineClass = styles['timeline'] ?? '';
  const expandedClass = styles['expanded'] ?? '';
  const collapsedClass = styles['collapsed'] ?? '';
  const stateClass = isExpanded ? expandedClass : collapsedClass;
  const combinedClassName = `${timelineClass} ${stateClass} ${className ?? ''}`.trim();

  // Shift timeline away from open drawers on desktop only
  const timelineRight = rightDrawerOpen && !isMobile ? '35%' : '0';

  const timelineContent = (
    <div
      data-testid="timeline"
      data-year={selectedYear}
      data-span={overlayRange ? Math.round(overlayRange.end - overlayRange.start) : undefined}
      data-expanded={isExpanded}
      className={combinedClassName}
      style={{ height: `${String(currentHeight)}px`, right: timelineRight, transition: 'right 300ms ease-in-out, height 500ms ease-in-out, bottom 280ms cubic-bezier(0.23, 1, 0.32, 1)' }}
      role="navigation"
      aria-label="Timeline navigation"
      tabIndex={0}
      onKeyDown={handleTimelineKeyDown}
    >
      <div className={styles['content']}>
        <VisTimelineWrapper
          key={isMobile ? 'mobile' : 'desktop'}
          ref={timelineRef}
          options={timelineOptions}
          initialStart={initialStart}
          initialEnd={initialEnd}
          items={timelineItems}
          groups={TIMELINE_GROUPS}
          onClick={handleEpicClick}
          onTimelineClick={handleTimelineClick}
          onFrame={handleFrame}
          onSettle={handleSettle}
          onGestureActivity={handleGestureActivity}
          onHaptic={handleHaptic}
          manualPan
          onPanEnd={() => {
            suppressClickRef.current = true;
            window.setTimeout(() => {
              suppressClickRef.current = false;
            }, 120);
          }}
          className={styles['visTimeline'] ?? ''}
        />

        {/* Années où la carte change : la frise montre où le décor bouge. */}
        <ChangeTicks />

        {/* Le trait est une règle fixe : le temps défile derrière lui. */}
        <div className={styles['centerLine']} data-testid="timeline-center-line" aria-hidden="true" />

        {/* Zoom hint — fades after a few seconds */}
        {showZoomHint && (
          <div className={styles['zoomHint']} aria-hidden="true">
            glisser pour explorer &middot; pincer pour zoomer
          </div>
        )}

        <TimelineOverlay ref={overlayRef} start={overlayRange?.start ?? null} end={overlayRange?.end ?? null} />

        {/* Pas d'un an : deux crans explicites, utilisables au doigt comme au
            clavier. Sans eux, avancer d'un an demandait de viser au pixel. */}
        <button
          type="button"
          className={[styles['step'], styles['stepBack']].filter(Boolean).join(' ')}
          onClick={() => { stepYear(-1); }}
          aria-label="Année précédente"
          data-testid="year-step-back"
        >
          ‹
        </button>

        {/* Année sous le trait : texte piloté à la rAF, jamais par React. */}
        <button
          ref={playheadRef}
          type="button"
          className={styles['playhead']}
          onClick={handleYearClick}
          aria-label={initialAria}
          data-testid="timeline-playhead"
        >
          {initialLabel}
        </button>

        <button
          type="button"
          className={[styles['step'], styles['stepForward']].filter(Boolean).join(' ')}
          onClick={() => { stepYear(1); }}
          aria-label="Année suivante"
          data-testid="year-step-forward"
        >
          ›
        </button>

        {/* Autoplay menu (Requirement 9.1-9.7) */}
        {isAutoplayMenuOpen && (
          <AutoplayMenu
            config={autoplayConfig}
            onConfigChange={setAutoplayConfig}
            onStart={handleAutoplayStart}
            onClose={handleAutoplayMenuClose}
          />
        )}

        {/* Epic Search Autocomplete (Requirement 8.1-8.7) */}
        {isSearchOpen && (
          <div className={styles['epicSearchContainer']}>
            <EpicSearchAutocomplete
              epics={getFilteredEpicItems()}
              onSelect={handleEpicSearchSelect}
              onClose={handleEpicSearchClose}
            />
          </div>
        )}
      </div>

      {/* Year dialog (Requirement 7.1-7.10) */}
      <YearDialog
        isOpen={isYearDialogOpen}
        onClose={handleYearDialogClose}
        onSubmit={handleYearDialogSubmit}
        initialYear={selectedYear}
      />
    </div>
  );

  // Use portal to render timeline outside the main DOM hierarchy
  if (!portalContainer) {
    return null;
  }

  return createPortal(timelineContent, portalContainer);
};

export default Timeline;
