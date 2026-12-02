/**
 * Images d'un article, gardées sur l'appareil pour la lecture hors ligne.
 *
 * Les vignettes viennent du CDN Wikimedia. On les range dans Cache Storage
 * (servies ensuite par le service worker), avec un budget par article : une
 * image trop lourde ou un dépassement arrête simplement la collecte.
 */

export const IMAGE_CACHE = 'vectemporel-images-v1';

/** Budget par article (vignettes comprises). */
export const ARTICLE_IMAGE_BUDGET = 2_500_000;

/** Une image plus lourde que ça n'est pas gardée. */
const MAX_IMAGE_BYTES = 600_000;

function cacheAvailable(): boolean {
  return typeof caches !== 'undefined';
}

/** Garde les images d'un article, dans l'ordre, tant que le budget le permet. */
export async function cacheArticleImages(
  urls: string[],
  budget = ARTICLE_IMAGE_BUDGET,
): Promise<{ stored: number; bytes: number; skipped: number }> {
  if (!cacheAvailable() || urls.length === 0) return { stored: 0, bytes: 0, skipped: urls.length };
  const cache = await caches.open(IMAGE_CACHE);
  let bytes = 0;
  let stored = 0;
  let skipped = 0;

  for (const url of urls) {
    if (bytes >= budget) { skipped += 1; continue; }
    try {
      const existing = await cache.match(url);
      if (existing) {
        bytes += (await existing.clone().blob()).size;
        stored += 1;
        continue;
      }
      const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!response.ok) { skipped += 1; continue; }
      const blob = await response.clone().blob();
      if (blob.size > MAX_IMAGE_BYTES || bytes + blob.size > budget) { skipped += 1; continue; }
      await cache.put(url, response);
      bytes += blob.size;
      stored += 1;
    } catch {
      skipped += 1;
    }
  }
  return { stored, bytes, skipped };
}

export interface ImageCacheStats {
  images: number;
  bytes: number;
}

export async function imageCacheStats(): Promise<ImageCacheStats> {
  if (!cacheAvailable()) return { images: 0, bytes: 0 };
  const cache = await caches.open(IMAGE_CACHE);
  const keys = await cache.keys();
  let bytes = 0;
  for (const request of keys) {
    const response = await cache.match(request);
    if (!response) continue;
    bytes += (await response.clone().blob()).size;
  }
  return { images: keys.length, bytes };
}

export async function clearImageCache(): Promise<void> {
  if (!cacheAvailable()) return;
  await caches.delete(IMAGE_CACHE);
}
