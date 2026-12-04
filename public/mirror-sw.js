/* Miroir API local — sert les réponses extraites de l'API Chronas, sans réseau externe. */
const PREFIX = new URL('./api/v1/', self.location.href).pathname;
const BUILD_VERSION = '__BUILD_VERSION__';
const CACHE_NAME = `vectemporel-api-${BUILD_VERSION}`;
const CACHE_PREFIX = 'vectemporel-api-';
const SHELL_CACHE = `vectemporel-shell-${BUILD_VERSION}`;
const SHELL_PREFIX = 'vectemporel-shell-';
// Images d'articles : cache séparé, non versionné (les URL sont stables).
const IMAGE_CACHE = 'vectemporel-images-v1';
const MAX_DECOMPRESSED_CACHE = 12;
const decompressedCache = new Map();
const resolvedCandidates = new Map();

self.addEventListener('install', (event) => {
  // Coquille de l'application : sans elle, la page ne s'ouvre pas hors ligne.
  event.waitUntil((async () => {
    try {
      const listUrl = new URL('./precache.json', self.location.href).toString();
      const response = await fetch(listUrl, { cache: 'no-store' });
      const files = await response.json();
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(files.map((file) => new URL(file, self.location.href).toString()));
    } catch {
      // Pas de liste : l'app fonctionnera en ligne seulement.
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names
    .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
    .map((name) => caches.delete(name)));
  await Promise.all(names
    .filter((name) => name.startsWith(SHELL_PREFIX) && name !== SHELL_CACHE)
    .map((name) => caches.delete(name)));
  decompressedCache.clear();
  resolvedCandidates.clear();
  await self.clients.claim();
  const clients = await self.clients.matchAll({ type: 'window' });
  for (const client of clients) {
    client.postMessage({ type: 'VECTEMPOREL_CACHE_RESET', version: BUILD_VERSION });
  }
})()));

function decompress(buffer) {
  if (typeof DecompressionStream === 'undefined') return null;
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream, { headers: { 'Content-Type': 'application/json' } });
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Images Wikimedia : servies depuis le cache local, pour la lecture hors
  // ligne des articles déjà consultés.
  if (url.hostname.endsWith('wikimedia.org') && event.request.destination === 'image') {
    event.respondWith((async () => {
      const cache = await caches.open(IMAGE_CACHE);
      const hit = await cache.match(event.request.url);
      if (hit) return hit;
      try {
        return await fetch(event.request);
      } catch {
        return Response.error();
      }
    })());
    return;
  }

  // Coquille : navigation et fichiers versionnés, servis depuis le cache
  // quand le réseau manque. Les articles restent lisibles hors ligne.
  if (url.origin === self.location.origin) {
    if (event.request.mode === 'navigate') {
      event.respondWith((async () => {
        try {
          return await fetch(event.request);
        } catch {
          const cache = await caches.open(SHELL_CACHE);
          const hit = await cache.match(new URL('./index.html', self.location.href).toString());
          return hit ?? Response.error();
        }
      })());
      return;
    }
    if (url.pathname.includes('/assets/') || url.pathname.endsWith('/precache.json')) {
      event.respondWith((async () => {
        const cache = await caches.open(SHELL_CACHE);
        const hit = await cache.match(event.request, { ignoreSearch: true });
        if (hit) return hit;
        return fetch(event.request);
      })());
      return;
    }
    if (url.pathname.includes('/parcours/')) {
      // Cours : manifeste et quizz sont petits et doivent être là hors ligne.
      event.respondWith((async () => {
        const cache = await caches.open(SHELL_CACHE);
        const hit = await cache.match(event.request);
        if (hit) return hit;
        const response = await fetch(event.request);
        if (response.ok) await cache.put(event.request, response.clone());
        return response;
      })());
      return;
    }
    if (url.pathname.includes('/research/')) {
      event.respondWith((async () => {
        const cache = await caches.open(SHELL_CACHE);
        const hit = await cache.match(event.request);
        if (hit) return hit;
        const response = await fetch(event.request);
        if (response.ok) await cache.put(event.request, response.clone());
        return response;
      })());
      return;
    }
  }
  // Pack binaire de l'atlas : cache-first, disponible hors ligne.
  if (url.origin === self.location.origin && url.pathname.includes('/atlas-pack/')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    })());
    return;
  }
  if (url.origin !== self.location.origin || !url.pathname.startsWith(PREFIX)) return;
  let name = url.pathname.slice(PREFIX.length).replace(/^\/+|\/+$/g, '');
  const query = url.search.replace(/^\?/, '');
  if (query) name = `${name}?${query}`;
  const safe = name.replace(/[^\w./-]/g, '_');
  const key = name.startsWith('areas/') ? name : `raw/${safe}`;
  const candidates = [];
  // Pour les marqueurs, le fichier de l'année est le bon candidat : le tester
  // en premier évite trois allers-retours 404 à chaque chargement.
  if (name.startsWith('markers')) {
    const base = name.split('?')[0];
    const year = new URLSearchParams(url.search).get('year');
    if (year) {
      candidates.push(
        `raw/${base}_year_${year}.json.gz`,
        `raw/${base}_year_${year}.gz`,
        `raw/${base}_year_${year}.json`,
        `raw/${base}_year_${year}`,
      );
    }
  }
  candidates.push(`${key}.json.gz`, `${key}.gz`, `${key}.json`, `${key}`, `${name}`);
  event.respondWith((async () => {
    // Le miroir est aussi une mémoire : une réponse déjà servie reste
    // disponible hors ligne, y compris après un redémarrage du navigateur.
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(url.toString());
    if (cached) return cached;

    // Les noms de fichiers du miroir ne suivent pas une règle unique : on
    // interroge les candidats en parallèle, le premier qui répond gagne. Le
    // gagnant est mémorisé pour que les requêtes suivantes n'en fassent qu'une.
    const known = resolvedCandidates.get(name);
    const ordered = known ? [known, ...candidates.filter((candidate) => candidate !== known)] : candidates;
    const attempts = await Promise.all(ordered.map(async (candidate) => {
      try {
        const response = await fetch(new URL(`./api/v1/${candidate}`, self.location.href));
        return response.ok ? { candidate, response } : null;
      } catch {
        return null;
      }
    }));
    const hit = attempts.find((attempt) => attempt !== null);
    if (!hit) {
      return new Response(JSON.stringify({ error: 'missing local API response', path: name }), {
        status: 404, headers: { 'Content-Type': 'application/json' },
      });
    }
    resolvedCandidates.set(name, hit.candidate);
    let payload = hit.response;
    if (hit.candidate.endsWith('.gz')) {
      const memory = decompressedCache.get(hit.candidate);
      if (memory) {
        payload = new Response(memory, { headers: { 'Content-Type': 'application/json' } });
      } else {
        const decompressed = decompress(await hit.response.arrayBuffer());
        if (decompressed) {
          const text = await decompressed.text();
          decompressedCache.set(hit.candidate, text);
          while (decompressedCache.size > MAX_DECOMPRESSED_CACHE) {
            decompressedCache.delete(decompressedCache.keys().next().value);
          }
          payload = new Response(text, { headers: { 'Content-Type': 'application/json' } });
        }
      }
    }
    void cache.put(url.toString(), payload.clone());
    return payload;
  })());
});
