/**
 * Réglages de la traduction hors ligne : ce que le navigateur garde, combien
 * de place, et la main pour vider ou rendre le stockage persistant.
 */

import { useCallback, useEffect, useState } from 'react';
import styles from './TranslationSettings.module.css';
import { cacheStats, clearCache, DEFAULT_CAP_BYTES, type CacheStats } from '../../../features/placeTimeline/translationCache';
import { clearImageCache, imageCacheStats, type ImageCacheStats } from '../../../features/placeTimeline/offlineImages';

/** `navigator.storage.persisted()` n'existe pas partout. */
async function persistedOrFalse(): Promise<boolean> {
  const api = navigator.storage as Partial<StorageManager> | undefined;
  if (typeof api?.persisted !== 'function') return false;
  return await api.persisted();
}

async function requestPersistence(): Promise<boolean> {
  const api = navigator.storage as Partial<StorageManager> | undefined;
  if (typeof api?.persist !== 'function') return false;
  return await api.persist();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function TranslationSettings(): React.JSX.Element {
  const [stats, setStats] = useState<CacheStats | null>(null);
  const [images, setImages] = useState<ImageCacheStats | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setStats(await cacheStats());
    setImages(await imageCacheStats());
    setPersisted(await persistedOrFalse());
  }, []);

  useEffect(() => {
    const guard = { alive: true };
    void (async () => {
      const next = await cacheStats();
      if (guard.alive) setStats(next);
      const pics = await imageCacheStats();
      if (guard.alive) setImages(pics);
      const granted = await persistedOrFalse();
      if (guard.alive) setPersisted(granted);
    })();
    return () => { guard.alive = false; };
  }, []);

  const persist = useCallback(async () => {
    setPersisted(await requestPersistence());
  }, []);

  const wipe = useCallback(async () => {
    setBusy(true);
    await clearCache();
    await clearImageCache();
    await refresh();
    setBusy(false);
  }, [refresh]);

  return (
    <div className={styles['section']} data-testid="translation-settings">
      <div className={styles['label']}>Traduction hors ligne</div>

      <p className={styles['stat']} data-testid="translation-stats">
        {stats
          ? `${String(stats.complete)} article${stats.complete > 1 ? 's' : ''} en français · ${formatBytes(stats.bytes)} sur ${formatBytes(DEFAULT_CAP_BYTES)}`
          : 'Calcul du cache…'}
      </p>

      {images && images.images > 0 && (
        <p className={styles['stat']} data-testid="translation-images">
          {`${String(images.images)} images d’articles · ${formatBytes(images.bytes)}`}
        </p>
      )}

      <p className={styles['hint']}>
        Les articles traduits à l’écran sont enregistrés sur cet appareil : ils se
        rouvrent en français sans réseau et sans nouvelle requête de traduction.
      </p>

      <div className={styles['actions']}>
        <button type="button" className={styles['button']} onClick={() => { void wipe(); }} disabled={busy} data-testid="translation-clear">
          {busy ? 'Suppression…' : 'Vider le cache'}
        </button>
        <button
          type="button"
          className={styles['button']}
          onClick={() => { void persist(); }}
          disabled={persisted === true}
          data-testid="translation-persist"
        >
          {persisted ? 'Stockage persistant accordé' : 'Éviter la purge automatique'}
        </button>
      </div>

      <p className={styles['legal']}>
        Traductions fournies par Google Translate, stockées uniquement sur cet appareil.
      </p>
    </div>
  );
}

export default TranslationSettings;
