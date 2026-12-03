/**
 * Repères de changement sur la frise.
 *
 * Un petit trait à chaque année où la carte change réellement, dans la
 * dimension de couleur active. L'utilisateur voit où le décor bouge, et donc
 * où avancer d'un an ne sert à rien — le complément naturel du pas d'un an
 * sans rechargement.
 *
 * Dessiné sur un canvas de la largeur de la frise, redessiné à la rAF pendant
 * les gestes ; rien n'est écrit dans React.
 */

import { useEffect, useRef } from 'react';
import styles from './ChangeTicks.module.css';
import { useMapStore } from '../../../stores/mapStore';
import { subscribeTimelineFrame } from '../../../features/timeline/timelineSignal';
import { changeYears, isYearIndexReady, loadYearIndex, type YearDimension } from '../../../features/map/yearIndex';

/** Au-delà, les traits se collent : on n'affiche rien plutôt que du bruit. */
const MAX_SPAN_FOR_TICKS = 2000;
/** En dessous de cet écart en pixels, les traits deviennent une bande. */
const MIN_TICK_GAP = 7;

function dimensionOf(color: string): YearDimension {
  if (color === 'culture') return 'culture';
  if (color === 'religion' || color === 'religionGeneral') return 'religion';
  if (color === 'population') return 'population';
  return 'ruler';
}

export const ChangeTicks: React.FC = (): React.JSX.Element => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef({ center: 1000, span: 500, width: 0 });
  const drawRef = useRef<(() => void) | null>(null);
  const activeColor = useMapStore((state) => state.activeColor);
  // La dimension est lue dans l'effet de dessin, jamais pendant le rendu.
  const dimensionRef = useRef<YearDimension>(dimensionOf(activeColor));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let frame = 0;

    const draw = (): void => {
      frame = 0;
      const { center, span, width } = frameRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const height = canvas.clientHeight;
      const cssWidth = width > 0 ? width : canvas.clientWidth;

      if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(cssWidth * dpr);
        canvas.height = Math.round(height * dpr);
      }
      const context = canvas.getContext('2d');
      if (!context) return;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, cssWidth, height);

      if (span > MAX_SPAN_FOR_TICKS || span <= 0 || cssWidth <= 0) return;

      const from = center - span / 2;
      const to = center + span / 2;
      const years = changeYears(dimensionRef.current, from, to);
      // Un trait au moins tous les `minGap` pixels : au-delà c'est une bande.
      const minGap = MIN_TICK_GAP;
      let lastX = -Infinity;
      context.lineWidth = 1;
      for (const year of years) {
        const x = Math.round(((year - from) / span) * cssWidth) + 0.5;
        if (x < 0 || x > cssWidth || x - lastX < minGap) continue;
        lastX = x;
        // Repère court juste au-dessus des graduations : lisible sans être un
        // mur de traits quand la fenêtre est large.
        context.strokeStyle = 'rgba(198, 62, 48, 0.34)';
        context.beginPath();
        context.moveTo(x, Math.round(height * 0.44));
        context.lineTo(x, Math.round(height * 0.58));
        context.stroke();
      }
    };

    // `schedule` est déclarée avant d'être mémorisée : le changement de
    // dimension redessine sans attendre une frame de la frise.
    const schedule = (): void => {
      if (frame === 0) frame = requestAnimationFrame(draw);
    };
    drawRef.current = schedule;

    const unsubscribe = subscribeTimelineFrame((next) => {
      frameRef.current = { center: next.center, span: next.span, width: next.width };
      schedule();
    });

    // L'index peut échouer une première fois (service worker en cours
    // d'installation) : on retente après un court délai.
    const ensureIndex = (attempt: number): void => {
      void loadYearIndex().then(() => {
        if (isYearIndexReady() || attempt >= 3) { schedule(); return; }
        window.setTimeout(() => { ensureIndex(attempt + 1); }, 1500);
      });
    };
    ensureIndex(0);
    // La mise en page (barre de navigation, bandeau d'ère) peut bouger après le
    // premier rendu : un second tracé garantit des repères bien placés.
    const settle = window.setTimeout(schedule, 900);

    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => { schedule(); });
    observer?.observe(canvas);
    schedule();

    return () => {
      window.clearTimeout(settle);
      unsubscribe();
      observer?.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, []);

  // Un changement de dimension change les repères sans bouger la fenêtre.
  useEffect(() => {
    dimensionRef.current = dimensionOf(activeColor);
    drawRef.current?.();
  }, [activeColor]);

  return <canvas ref={canvasRef} className={styles['ticks']} aria-hidden="true" data-testid="timeline-change-ticks" />;
};
