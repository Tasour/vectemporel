/**
 * Fil d'Ariane discret : un bouton « ‹ » qui déplie la liste des étapes
 * visitées. Revenir sur une étape restaure l'année, la carte et le lecteur.
 */

import { useCallback, useState } from 'react';
import { useTrailStore } from '../../../features/navigation/trailStore';
import { useTimelineStore } from '../../../stores/timelineStore';
import { useMapStore } from '../../../stores/mapStore';
import { usePlaceReaderStore } from '../../../features/placeTimeline/placeReaderStore';
import type { ReaderTarget } from '../../../features/placeTimeline/placeReaderStore';
import styles from './TrailButton.module.css';

export function TrailButton(): React.JSX.Element | null {
  const steps = useTrailStore((state) => state.steps);
  const truncateAfter = useTrailStore((state) => state.truncateAfter);
  const [open, setOpen] = useState(false);

  const restore = useCallback((id: number) => {
    const step = useTrailStore.getState().steps.find((entry) => entry.id === id);
    if (!step) return;
    // On revient à cet endroit précis, et tout ce qui suivait disparaît :
    // exactement le comportement attendu d'un historique.
    truncateAfter(id);
    setOpen(false);
    useTimelineStore.getState().setYear(step.year);
    useTimelineStore.getState().requestCenterOnYear(step.year);
    if (step.camera) {
      useMapStore.getState().setViewport({ ...step.camera });
    }
    const reader = usePlaceReaderStore.getState();
    if (step.reader) {
      const { kind, name, tab, dimension, id, wiki } = step.reader;
      const wikiTarget = (wiki ?? null) as ReaderTarget extends { wiki: infer W } ? W : null;
      const target: ReaderTarget = kind === 'province'
        ? { kind: 'province', name, wiki: wikiTarget }
        : {
          kind: 'entity',
          name,
          dimension: dimension ?? 'ruler',
          ...(id ? { id } : {}),
          wiki: wikiTarget,
        };
      reader.open(target, (tab ?? undefined) as never);
    } else if (reader.target) {
      reader.close();
    }
  }, [truncateAfter]);

  if (steps.length === 0) return null;

  return (
    <div className={styles['root']}>
      <button
        type="button"
        className={styles['toggle']}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label="Historique de navigation"
        title="Historique de navigation"
      >
        ‹
      </button>
      {open && (
        <ol className={styles['list']} aria-label="Étapes visitées">
          {steps.map((step) => (
            <li key={step.id}>
              <button type="button" className={styles['step']} onClick={() => restore(step.id)}>
                <span className={styles['label']}>{step.label}</span>
                <span className={styles['year']}>{Math.round(step.year)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default TrailButton;
