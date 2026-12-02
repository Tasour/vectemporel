/**
 * Lecteur intégré : la frise du lieu ou la page Wikipédia s'ouvrent dans une
 * fenêtre de l'onglet, jamais dans un nouvel onglet (motif Noeta).
 *
 * Province → iframe de `lieu/index.html`, payload envoyé par `postMessage`
 * (l'iframe est en origine opaque, donc sans accès au stockage).
 * Entité   → iframe de l'article Wikipédia, avec « Ouvrir l'original ».
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './PlaceReader.module.css';
import { usePlaceReaderStore, type ReaderTarget } from './placeReaderStore';
import { openEntityReader } from './openReaders';
import type { AreaColorDimension } from '../../stores/mapStore';
import { buildPlacePayloadFor } from './openPlaceTimeline';
import { useTimelineStore } from '../../stores/timelineStore';
import type { PlacePayload } from './placeModel';

const FOCUSABLE = 'a[href], button:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

export function PlaceReader(): React.JSX.Element | null {
  const target = usePlaceReaderStore((state) => state.target);
  const close = usePlaceReaderStore((state) => state.close);

  if (!target) return null;
  return <ReaderShell target={target} onClose={close} />;
}

interface ReaderShellProps {
  target: ReaderTarget;
  onClose: () => void;
}

function ReaderShell({ target, onClose }: ReaderShellProps): React.JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const nodes = dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!nodes?.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previous?.focus();
    };
  }, [onClose]);

  // Les items de la frise demandent l'ouverture d'une entité.
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const data = event.data as
        | { type?: string; name?: string; wiki?: string; dimension?: string }
        | null;
      if (data?.type !== 'vectemporel:open-entity' || !data.name) return;
      const allowed: AreaColorDimension[] = ['ruler', 'culture', 'religion', 'religionGeneral'];
      const dimension = data.dimension && allowed.includes(data.dimension as AreaColorDimension)
        ? (data.dimension as Exclude<AreaColorDimension, 'population'>)
        : 'ruler';
      // L'entité s'ouvre dans la même fenêtre : on ne quitte pas la frise.
      void openEntityReader({
        dimension,
        name: data.name,
        ...(data.wiki ? { enwikiSlug: data.wiki } : {}),
      });
    };
    window.addEventListener('message', onMessage);
    return () => { window.removeEventListener('message', onMessage); };
  }, []);

  const eyebrow = target.kind === 'province' ? 'Frise du lieu' : 'Wikipédia';

  // Portail vers body : le shell de l'app peut porter un transform, qui
  // rendrait `position: fixed` relatif au shell au lieu de la fenêtre.
  return createPortal(
    <div className={styles['backdrop']} data-testid="place-reader">
      <div
        ref={dialogRef}
        className={styles['dialog']}
        role="dialog"
        aria-modal="true"
        aria-labelledby="place-reader-title"
      >
        <header className={styles['bar']}>
          <button
            ref={closeRef}
            type="button"
            className={styles['icon']}
            onClick={onClose}
            aria-label="Fermer"
            data-testid="place-reader-close"
          >
            ✕
          </button>
          <div className={styles['heading']}>
            <span className={styles['eyebrow']}>{eyebrow}</span>
            <h2 id="place-reader-title">{target.name}</h2>
          </div>
          {target.wiki && (
            <a
              className={styles['original']}
              href={target.wiki.url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="place-reader-original"
            >
              Ouvrir l’original ↗
            </a>
          )}
        </header>

        <ReaderBody key={`${target.kind}:${target.name}`} target={target} />

        <footer className={styles['foot']}>
          <span>Données Chronas</span>
          <span aria-hidden="true">·</span>
          <span>
            Texte Wikipédia sous{' '}
            <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">
              CC BY-SA 4.0
            </a>
          </span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

function ReaderBody({ target }: { target: ReaderTarget }): React.JSX.Element {
  const year = useTimelineStore((state) => state.selectedYear);
  const [payload, setPayload] = useState<PlacePayload | null>(null);
  const [failed, setFailed] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (target.kind !== 'province') return undefined;
    let cancelled = false;
    void buildPlacePayloadFor({ province: target.name, year })
      .then((built) => {
        if (cancelled) return;
        if (built) setPayload(built);
        else setFailed(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => { cancelled = true; };
  }, [target, year]);

  // Le payload part dès qu'il est prêt, l'iframe étant peut-être déjà chargée.
  useEffect(() => {
    if (!payload) return;
    frameRef.current?.contentWindow?.postMessage({ type: 'vectemporel:place-payload', payload }, '*');
  }, [payload]);

  const sendPayload = useCallback(() => {
    if (!payload) return;
    frameRef.current?.contentWindow?.postMessage({ type: 'vectemporel:place-payload', payload }, '*');
  }, [payload]);

  const frameSrc = target.kind === 'province'
    ? new URL('lieu/index.html', document.baseURI).toString()
    : (target.wiki?.url ?? '');

  const loading = target.kind === 'province' && !payload && !failed;
  const unresolved = target.kind === 'entity' && !target.wiki;

  return (
    <div className={styles['body']}>
      {loading && <p className={styles['status']} role="status">Construction de la frise…</p>}
      {failed && <p className={styles['status']} role="status">Aucune donnée pour cette province.</p>}
      {unresolved && (
        <p className={styles['status']} role="status">
          Page Wikipédia non résolue pour cette entité.
        </p>
      )}
      {frameSrc && (
        <iframe
          ref={frameRef}
          className={styles['frame']}
          src={frameSrc}
          title={target.kind === 'province' ? `Frise — ${target.name}` : `Wikipédia — ${target.name}`}
          onLoad={sendPayload}
          sandbox={
            target.kind === 'province'
              ? 'allow-scripts allow-popups allow-popups-to-escape-sandbox'
              : 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms'
          }
          referrerPolicy="no-referrer"
        />
      )}
    </div>
  );
}
