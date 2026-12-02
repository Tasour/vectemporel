/**
 * Cache de traduction hors ligne.
 *
 * Un enregistrement par article : les textes traduits, dans l'ordre des
 * fragments, gzippés dans un Blob. Un petit dictionnaire partagé stocke les
 * chaînes courtes qui reviennent partout (« Histoire », « Géographie »…).
 *
 * Purge LRU par article : un article est disponible en entier hors ligne, ou
 * pas du tout.
 */

const DB_NAME = 'vectemporel-translations';
const DB_VERSION = 1;
const STORE_ARTICLES = 'articles';
const STORE_DICT = 'dict';

/** Plafond par défaut du cache complet. */
export const DEFAULT_CAP_BYTES = 12 * 1024 * 1024;
/** En dessous, un fragment est mutualisé dans le dictionnaire. */
const DICT_MAX_LEN = 120;

export interface ArticleRecord {
  slug: string;
  version: number;
  lang: string;
  /** Empreinte du HTML source : invalide la traduction si l'article change. */
  sourceHash: string;
  texts: string[];
  complete: boolean;
  translatedAt: number;
  lastUsed: number;
  bytes: number;
  /** Contenu gzippé ; présent en base, absent dans l'objet rendu à l'appelant. */
  blob?: Blob;
}

export interface DictRecord {
  hash: string;
  source: string;
  translated: string;
  lastUsed: number;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ARTICLES)) {
        const store = db.createObjectStore(STORE_ARTICLES, { keyPath: 'slug' });
        store.createIndex('lastUsed', 'lastUsed');
      }
      if (!db.objectStoreNames.contains(STORE_DICT)) {
        const store = db.createObjectStore(STORE_DICT, { keyPath: 'hash' });
        store.createIndex('lastUsed', 'lastUsed');
      }
    };
    request.onsuccess = () => { resolve(request.result); };
    request.onerror = () => { resolve(null); };
    request.onblocked = () => { resolve(null); };
  });
}

async function gzip(text: string): Promise<Blob> {
  if (typeof CompressionStream === 'undefined') return new Blob([text]);
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(stream).arrayBuffer()], { type: 'application/gzip' });
}

async function gunzip(blob: Blob): Promise<string> {
  if (typeof DecompressionStream === 'undefined') return blob.text();
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

export function hashText(value: string): string {
  // FNV-1a 32 bits : suffisant pour une clé de cache locale.
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

/** Lit un article traduit, s'il est complet et à jour. */
export async function readArticle(slug: string, version: number, sourceHash: string): Promise<ArticleRecord | null> {
  const db = await openDb();
  if (!db) return null;

  const record = await new Promise<ArticleRecord | null>((resolve) => {
    const tx = db.transaction(STORE_ARTICLES, 'readonly');
    const request = tx.objectStore(STORE_ARTICLES).get(slug);
    request.onsuccess = () => {
      const found = request.result as ArticleRecord | undefined;
      resolve(found ?? null);
    };
    request.onerror = () => { resolve(null); };
  });

  if (!record) return null;
  if (record.version !== version || record.sourceHash !== sourceHash || !record.complete) {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_ARTICLES, 'readwrite');
      tx.objectStore(STORE_ARTICLES).delete(slug);
      tx.oncomplete = () => { resolve(); };
      tx.onerror = () => { resolve(); };
    });
    return null;
  }
  if (!record.blob) return null;

  let texts: string[];
  try {
    texts = JSON.parse(await gunzip(record.blob)) as string[];
  } catch {
    return null;
  }

  // Fraîcheur : hors de la transaction de lecture, qui n'est plus active
  // une fois la décompression asynchrone terminée.
  void new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_ARTICLES, 'readwrite');
    tx.objectStore(STORE_ARTICLES).put({ ...record, lastUsed: Date.now() });
    tx.oncomplete = () => { resolve(); };
    tx.onerror = () => { resolve(); };
    tx.onabort = () => { resolve(); };
  });

  return { ...record, texts };
}

/** Écrit un article traduit (gzip), avec purge LRU si le plafond est atteint. */
export async function writeArticle(
  record: Omit<ArticleRecord, 'bytes' | 'translatedAt' | 'lastUsed'>,
  capBytes = DEFAULT_CAP_BYTES,
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const blob = await gzip(JSON.stringify(record.texts));
  const entry = {
    ...record,
    blob,
    texts: [],
    bytes: blob.size,
    translatedAt: Date.now(),
    lastUsed: Date.now(),
  };
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_ARTICLES, 'readwrite');
    tx.objectStore(STORE_ARTICLES).put(entry);
    tx.oncomplete = () => { resolve(); };
    tx.onerror = () => { resolve(); };
  });
  await evict(capBytes);
}

/** Purge les articles les moins récemment utilisés au-delà du plafond. */
export async function evict(capBytes = DEFAULT_CAP_BYTES): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const records = await new Promise<ArticleRecord[]>((resolve) => {
    const tx = db.transaction(STORE_ARTICLES, 'readonly');
    const request = tx.objectStore(STORE_ARTICLES).getAll();
    request.onsuccess = () => { resolve(request.result as ArticleRecord[]); };
    request.onerror = () => { resolve([]); };
  });
  let total = records.reduce((sum, record) => sum + record.bytes, 0);
  if (total <= capBytes) return;
  const oldest = records.sort((a, b) => a.lastUsed - b.lastUsed);
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_ARTICLES, 'readwrite');
    const store = tx.objectStore(STORE_ARTICLES);
    for (const record of oldest) {
      if (total <= capBytes) break;
      store.delete(record.slug);
      total -= record.bytes;
    }
    tx.oncomplete = () => { resolve(); };
    tx.onerror = () => { resolve(); };
  });
}

/** Dictionnaire partagé des chaînes courtes. */
export async function readDict(hashes: string[]): Promise<Map<string, string>> {
  const db = await openDb();
  const out = new Map<string, string>();
  if (!db || hashes.length === 0) return out;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_DICT, 'readonly');
    const store = tx.objectStore(STORE_DICT);
    for (const hash of hashes) {
      const request = store.get(hash);
      request.onsuccess = () => {
        const record = request.result as DictRecord | undefined;
        if (record) out.set(hash, record.translated);
      };
    }
    tx.oncomplete = () => { resolve(); };
    tx.onerror = () => { resolve(); };
  });
  return out;
}

export async function writeDict(entries: { source: string; translated: string }[]): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const short = entries.filter((entry) => entry.source.length <= DICT_MAX_LEN);
  if (short.length === 0) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_DICT, 'readwrite');
    const store = tx.objectStore(STORE_DICT);
    for (const entry of short) {
      store.put({
        hash: `${String(entry.source.length)}:${hashText(entry.source)}`,
        source: entry.source,
        translated: entry.translated,
        lastUsed: Date.now(),
      } satisfies DictRecord);
    }
    tx.oncomplete = () => { resolve(); };
    tx.onerror = () => { resolve(); };
  });
}

export interface CacheStats {
  articles: number;
  bytes: number;
  complete: number;
}

export async function cacheStats(): Promise<CacheStats> {
  const db = await openDb();
  if (!db) return { articles: 0, bytes: 0, complete: 0 };
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_ARTICLES, 'readonly');
    const request = tx.objectStore(STORE_ARTICLES).getAll();
    request.onsuccess = () => {
      const records = request.result as ArticleRecord[];
      resolve({
        articles: records.length,
        bytes: records.reduce((sum, record) => sum + record.bytes, 0),
        complete: records.filter((record) => record.complete).length,
      });
    };
    request.onerror = () => { resolve({ articles: 0, bytes: 0, complete: 0 }); };
  });
}

export async function clearCache(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction([STORE_ARTICLES, STORE_DICT], 'readwrite');
    tx.objectStore(STORE_ARTICLES).clear();
    tx.objectStore(STORE_DICT).clear();
    tx.oncomplete = () => { resolve(); };
    tx.onerror = () => { resolve(); };
  });
}
