/**
 * Construit le corpus de recherche (Wikipédia + Wikidata) une seule fois, puis
 * le publie en fichiers gzip par province et par entité.
 *
 *   npx tsx scripts/build-research.ts --limit 20
 *   npx tsx scripts/build-research.ts --resume
 *
 * Garde-fous : 1,5 requête/s, backoff sur 429, checkpoint, écriture atomique,
 * et un fichier n'est réécrit que si son contenu change.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');

/** Même règle que l'application : accents retirés, minuscules, tirets. */
function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
const OUT_DIR = path.join(ROOT, 'public/research');
const CACHE_DIR = path.join(ROOT, 'research/.cache');
const PROVINCE_DIR = path.join(OUT_DIR, 'provinces');
const ENTITY_DIR = path.join(OUT_DIR, 'entities');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const PROGRESS = path.join(CACHE_DIR, 'progress.json');
const METADATA_CACHE = path.join(CACHE_DIR, 'metadata.json');

const MIRROR = 'https://tasour.github.io/vectemporel/api/v1';
/** Fichier réellement publié sur gh-pages : le miroir n'a pas de route `/metadata`. */
const MIRROR_METADATA = `${MIRROR}/raw/metadata_type_g_f_provinces_ruler_culture_religion_capital_province_religionGeneral.json`;
const FR_API = 'https://fr.wikipedia.org/w/api.php';
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const USER_AGENT = 'Vectemporel-research/1.0 (https://github.com/tasour/vectemporel; corpus build)';
const CORPUS_VERSION = 1;

interface Options {
  limit: number;
  only: 'all' | 'provinces' | 'entities';
  resume: boolean;
  concurrency: number;
  rate: number;
  events: boolean;
  manifestOnly: boolean;
}

function parseArgs(argv: string[]): Options {
  const get = (name: string): string | undefined => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  return {
    limit: Number.parseInt(get('--limit') ?? '0', 10) || 0,
    only: (get('--only') as Options['only']) ?? 'all',
    resume: argv.includes('--resume'),
    concurrency: Number.parseInt(get('--concurrency') ?? '2', 10) || 2,
    rate: Number.parseFloat(get('--rate') ?? '1') || 1,
    events: !argv.includes('--no-events'),
    manifestOnly: argv.includes('--manifest-only'),
  };
}

/* ------------------------------------------------------------------ */
/* Réseau : débit borné + backoff                                      */
/* ------------------------------------------------------------------ */

let nextSlot = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

async function throttle(rate: number): Promise<void> {
  const interval = 1000 / rate;
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + interval;
  await sleep(at - now);
}

async function fetchJson(url: string, rate: number, attempt = 0): Promise<unknown> {
  await throttle(rate);
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(); }, 20_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    const body = await response.text();
    if (response.status === 429 || !body.trimStart().startsWith('{')) {
      process.stderr.write(`  ⚠ ${String(response.status)} ${url.slice(0, 90)} → ${JSON.stringify(body.slice(0, 120))}\n`);
      if (attempt < 4) {
        // Wikimedia limite durement les rafales : on attend vraiment.
        const wait = 30_000 * (2 ** attempt);
        process.stderr.write(`  ⏳ quota, pause ${String(wait / 1000)}s\n`);
        await sleep(wait);
        return fetchJson(url, rate, attempt + 1);
      }
      throw new Error('quota dépassé');
    }
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    return JSON.parse(body) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Résolution                                                          */
/* ------------------------------------------------------------------ */

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

interface PagePayload {
  query?: {
    pages?: Record<string, {
      title?: string;
      missing?: string;
      extract?: string;
      pageprops?: { wikibase_item?: string };
    }>;
  };
}

/** Extrait le titre d'un champ `wikiUrl` (URL complète ou titre nu). */
export function enwikiSlug(raw: string | undefined): string | null {
  if (!raw) return null;
  const match = /\/wiki\/(.+)$/.exec(raw);
  if (match?.[1]) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  }
  if (/^https?:/i.test(raw)) return null;
  return raw.trim() || null;
}

/**
 * Dernier recours : recherche d'entité Wikidata, acceptée seulement si la
 * description désigne bien un territoire ou un peuple. Le résultat est marqué
 * « rapprochement » et non « exact ».
 */
const GEO_DESCRIPTION = /province|r[eé]gion|region|empire|royaume|kingdom|state|[eé]tat|peuple|tribu|tribe|ville|city|comt[eé]|county|duch[eé]|duchy|califat|caliphate|khanat|khaganate|sultanat|sultanate|principaut[eé]|principality|r[eé]publique|republic|dynastie|dynasty|colonie|colony|territoire|territory|seigneurie|baronnie|marche|march/i;

async function wikidataSearch(name: string, rate: number): Promise<{ title: string; qid: string } | null> {
  const searchUrl = `${WIKIDATA_API}?action=wbsearchentities&format=json&language=fr&uselang=fr&limit=5&search=${encodeURIComponent(name)}`;
  const payload = (await fetchJson(searchUrl, rate)) as {
    search?: { id?: string; label?: string; description?: string }[];
  };
  const hit = (payload.search ?? []).find(
    (entry) => entry.id !== undefined && entry.description !== undefined && GEO_DESCRIPTION.test(entry.description),
  );
  if (!hit?.id) return null;
  const entityUrl = `${WIKIDATA_API}?action=wbgetentities&format=json&props=sitelinks&sitefilter=frwiki&ids=${hit.id}`;
  const entity = (await fetchJson(entityUrl, rate)) as {
    entities?: Record<string, { sitelinks?: { frwiki?: { title?: string } } }>;
  };
  const title = Object.values(entity.entities ?? {})[0]?.sitelinks?.frwiki?.title;
  return title ? { title, qid: hit.id } : null;
}

async function frTitleFromEnwiki(slug: string, rate: number): Promise<string | null> {
  const url = `${WIKIDATA_API}?action=wbgetentities&format=json&redirects=yes&props=sitelinks&sitefilter=frwiki&sites=enwiki&titles=${encodeURIComponent(slug)}`;
  const payload = (await fetchJson(url, rate)) as {
    entities?: Record<string, { sitelinks?: { frwiki?: { title?: string } } }>;
  };
  const entity = Object.values(payload.entities ?? {})[0];
  return entity?.sitelinks?.frwiki?.title ?? null;
}

async function exactTitle(name: string, rate: number): Promise<string | null> {
  const url = `${FR_API}?action=query&format=json&redirects=1&titles=${encodeURIComponent(name)}`;
  const payload = (await fetchJson(url, rate)) as PagePayload;
  const page = Object.values(payload.query?.pages ?? {})[0];
  if (!page || page.missing !== undefined) return null;
  return page.title ?? null;
}

async function searchTitle(name: string, rate: number): Promise<string | null> {
  const url = `${FR_API}?action=query&format=json&list=search&srlimit=5&srsearch=${encodeURIComponent(name)}`;
  const payload = (await fetchJson(url, rate)) as { query?: { search?: { title?: string }[] } };
  const wanted = normalize(name);
  const hit = (payload.query?.search ?? []).find(
    (entry) => entry.title !== undefined && normalize(entry.title) === wanted,
  );
  return hit?.title ?? null;
}

interface Article {
  title: string;
  qid: string | null;
  intro: string;
  sections: { h: string; paras: string[] }[];
}

function cleanText(text: string): string {
  return text
    .replace(/\[\d+\]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseSections(text: string): { intro: string; sections: { h: string; paras: string[] }[] } {
  const lines = cleanText(text).split('\n');
  const intro: string[] = [];
  const sections: { h: string; paras: string[] }[] = [];
  let current: { h: string; paras: string[] } | null = null;

  for (const raw of lines) {
    const heading = /^==\s*([^=].*?)\s*==$/.exec(raw);
    if (heading?.[1]) {
      if (current) sections.push(current);
      current = { h: heading[1], paras: [] };
      continue;
    }
    const sub = /^===\s*([^=].*?)\s*===$/.exec(raw);
    if (sub?.[1]) {
      if (current) current.paras.push(`— ${sub[1]}`);
      continue;
    }
    if (raw.trim() === '') continue;
    if (current) current.paras.push(raw.trim());
    else intro.push(raw.trim());
  }
  if (current) sections.push(current);
  return { intro: intro.join('\n\n'), sections: sections.filter((section) => section.paras.length > 0) };
}

async function fetchArticle(title: string, rate: number): Promise<Article | null> {
  const url = `${FR_API}?action=query&format=json&redirects=1&prop=extracts|pageprops&explaintext=1&titles=${encodeURIComponent(title)}`;
  const payload = (await fetchJson(url, rate)) as PagePayload;
  const page = Object.values(payload.query?.pages ?? {})[0];
  if (!page || page.missing !== undefined || !page.extract) return null;
  const parsed = parseSections(page.extract);
  return {
    title: page.title ?? title,
    qid: page.pageprops?.wikibase_item ?? null,
    intro: parsed.intro,
    sections: parsed.sections,
  };
}

/* ------------------------------------------------------------------ */
/* Événements Wikidata                                                 */
/* ------------------------------------------------------------------ */

const TIME_PROPERTIES: Record<string, string> = {
  P585: 'date',
  P580: 'début',
  P582: 'fin',
  P571: 'fondation',
  P576: 'dissolution',
};

interface Claim {
  mainsnak?: {
    datavalue?: { value?: { time?: string } };
    datatype?: string;
  };
  rank?: string;
}

function yearOf(time: string | undefined): number | null {
  if (!time) return null;
  const match = /^([+-])?(\d{1,4})-/.exec(time);
  if (!match) return null;
  const year = Number.parseInt(match[2] ?? '', 10);
  if (!Number.isFinite(year)) return null;
  return match[1] === '-' ? -year : year;
}

async function fetchEvents(qid: string, label: string, rate: number): Promise<{ year: number; title: string; qid: string; url: string }[]> {
  const url = `${WIKIDATA_API}?action=wbgetentities&format=json&props=claims&ids=${qid}`;
  const payload = (await fetchJson(url, rate)) as {
    entities?: Record<string, { claims?: Record<string, Claim[]> }>;
  };
  const claims = Object.values(payload.entities ?? {})[0]?.claims ?? {};
  const events: { year: number; title: string; qid: string; url: string }[] = [];

  for (const [property, kind] of Object.entries(TIME_PROPERTIES)) {
    for (const claim of claims[property] ?? []) {
      if (claim.rank === 'deprecated') continue;
      const year = yearOf(claim.mainsnak?.datavalue?.value?.time);
      if (year === null || year < -2000 || year > 2000) continue;
      events.push({
        year,
        title: `${label} — ${kind}`,
        qid,
        url: `https://www.wikidata.org/wiki/${qid}`,
      });
    }
  }

  const unique = new Map<string, { year: number; title: string; qid: string; url: string }>();
  for (const event of events) unique.set(`${String(event.year)}|${event.title}`, event);
  return [...unique.values()].sort((a, b) => a.year - b.year).slice(0, 40);
}

/* ------------------------------------------------------------------ */
/* Écriture                                                            */
/* ------------------------------------------------------------------ */

function writeGzipIfChanged(file: string, value: unknown): { changed: boolean; bytes: number; sha: string } {
  const json = `${JSON.stringify(value)}\n`;
  const buffer = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 });
  const sha = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12);
  if (fs.existsSync(file)) {
    const current = fs.readFileSync(file);
    if (current.equals(buffer)) return { changed: false, bytes: buffer.length, sha };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, buffer);
  fs.renameSync(tmp, file);
  return { changed: true, bytes: buffer.length, sha };
}

interface Progress {
  provinces: Record<string, 'done' | 'unresolved' | 'failed'>;
  entities: Record<string, 'done' | 'unresolved' | 'failed'>;
}

function readProgress(): Progress {
  try {
    return JSON.parse(fs.readFileSync(PROGRESS, 'utf8')) as Progress;
  } catch {
    return { provinces: {}, entities: {} };
  }
}

function saveProgress(progress: Progress): void {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(PROGRESS, `${JSON.stringify(progress)}\n`);
}

/* ------------------------------------------------------------------ */
/* Métadonnées                                                         */
/* ------------------------------------------------------------------ */

interface MetadataPayload {
  ruler?: Record<string, [string, string, string?]>;
  culture?: Record<string, [string, string, string?]>;
  religion?: Record<string, [string, string, string?]>;
  religionGeneral?: Record<string, [string, string, string?]>;
  provinces?: { features?: { properties?: { name?: string; wikiUrl?: string } | null }[] };
}

async function loadMetadata(rate: number): Promise<MetadataPayload> {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  if (fs.existsSync(METADATA_CACHE)) {
    return JSON.parse(fs.readFileSync(METADATA_CACHE, 'utf8')) as MetadataPayload;
  }
  const payload = (await fetchJson(MIRROR_METADATA, rate)) as MetadataPayload;
  fs.writeFileSync(METADATA_CACHE, `${JSON.stringify(payload)}\n`);
  return payload;
}

function kindFile(kind: string): string {
  if (kind === 'religionGeneral') return 'foi';
  return kind;
}

/* ------------------------------------------------------------------ */
/* Programme principal                                                 */
/* ------------------------------------------------------------------ */

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.max(1, limit) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item === undefined) return;
      await worker(item, index);
    }
  });
  await Promise.all(runners);
}

/** Table nom → fichier, pour que l'app n'ait pas à devnier le slug. */
function buildIndex(files: { kind: 'province' | 'entity'; key: string; slug: string }[]): {
  provinces: Record<string, string>;
  entities: Record<string, string>;
} {
  const provinces: Record<string, string> = {};
  const entities: Record<string, string> = {};
  for (const file of files) {
    if (file.kind === 'province') provinces[file.key] = file.slug;
    else entities[file.key] = file.slug;
  }
  return { provinces, entities };
}

/** Reconstruit le manifeste en lisant les fichiers déjà écrits. */
function rebuildManifest(): void {
  const files: { kind: 'province' | 'entity'; key: string; slug: string; sha: string; bytes: number }[] = [];
  const scan = (dir: string, kind: 'province' | 'entity'): void => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.endsWith('.json.gz')) continue;
      const full = path.join(dir, entry);
      const buffer = fs.readFileSync(full);
      const slug = entry.replace(/\.json\.gz$/, '');
      let key = slug;
      try {
        const parsed = JSON.parse(zlib.gunzipSync(buffer).toString('utf8')) as { name?: string; kind?: string; id?: string };
        key = kind === 'province'
          ? (parsed.name ?? slug)
          : `${parsed.kind ?? ''}:${parsed.id ?? ''}`;
      } catch {
        key = slug;
      }
      files.push({
        kind,
        key,
        slug,
        sha: crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12),
        bytes: buffer.length,
      });
    }
  };
  scan(PROVINCE_DIR, 'province');
  scan(ENTITY_DIR, 'entity');

  const manifest = {
    version: CORPUS_VERSION,
    builtAt: new Date().toISOString(),
    counts: {
      provinces: files.filter((file) => file.kind === 'province').length,
      entities: files.filter((file) => file.kind === 'entity').length,
      provincesResolved: files.filter((file) => file.kind === 'province').length,
      entitiesResolved: files.filter((file) => file.kind === 'entity').length,
    },
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    index: buildIndex(files),
    files: files
      .map(({ kind, slug, sha, bytes: size }) => ({ kind, slug, sha, bytes: size }))
      .sort((a, b) => `${a.kind}:${a.slug}`.localeCompare(`${b.kind}:${b.slug}`)),
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest)}\n`);
  process.stdout.write(`manifeste reconstruit : ${String(files.length)} fichiers, ${(manifest.bytes / 1048576).toFixed(1)} Mo gz\n`);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.manifestOnly) {
    rebuildManifest();
    return;
  }
  const metadata = await loadMetadata(options.rate);
  const progress = options.resume ? readProgress() : { provinces: {}, entities: {} };

  // Titre enwiki de chaque province, fourni par les métadonnées Chronas :
  // c'est le seul identifiant fiable, les ids (« aachen », « abd-al-qays »)
  // ne sont pas des titres Wikipédia.
  const provinceWiki = new Map<string, string>();
  for (const feature of metadata.provinces?.features ?? []) {
    const name = feature.properties?.name;
    const wikiUrl = feature.properties?.wikiUrl;
    if (name && wikiUrl) provinceWiki.set(name, wikiUrl);
  }

  const metaNames = (metadata.provinces?.features ?? [])
    .map((feature) => feature.properties?.name)
    .filter((name): name is string => typeof name === 'string' && name.length > 0);
  const provinceNames = metaNames;

  const entityEntries: { key: string; kind: string; id: string; name: string; enwiki: string; slug: string }[] = [];
  for (const kind of ['ruler', 'culture', 'religion', 'religionGeneral'] as const) {
    const record = metadata[kind] ?? {};
    for (const [id, value] of Object.entries(record)) {
      entityEntries.push({
        key: `${kind}:${id}`,
        kind,
        id,
        name: value[0] || id,
        // Titre enwiki brut : Wikidata attend « Almohad_Caliphate », pas sa
        // forme slugifiée. Le slug ne sert qu'au nom de fichier.
        enwiki: value[2] ?? '',
        slug: slugify(value[2] || value[0] || id),
      });
    }
  }

  const provinces = options.limit > 0 ? provinceNames.slice(0, options.limit) : provinceNames;
  const entities = options.limit > 0 ? entityEntries.slice(0, options.limit) : entityEntries;

  process.stdout.write(`corpus v${String(CORPUS_VERSION)} — ${String(provinces.length)} provinces, ${String(entities.length)} entités\n`);

  const manifestFiles: { kind: 'province' | 'entity'; key: string; slug: string; sha: string; bytes: number }[] = [];
  let done = 0;
  const total = (options.only === 'entities' ? 0 : provinces.length) + (options.only === 'provinces' ? 0 : entities.length);
  const tick = (label: string): void => {
    done += 1;
    if (done % 10 === 0 || done === total) {
      process.stdout.write(`  ${String(done)}/${String(total)} ${label}\n`);
    }
    // Checkpoint régulier : une interruption ne coûte que quelques items.
    if (done % 25 === 0) saveProgress(progress);
  };

  if (options.only !== 'entities') {
    await mapLimit(provinces, options.concurrency, async (name) => {
      const slug = slugify(name);
      const provinceFile = path.join(PROVINCE_DIR, `${slug}.json.gz`);
      if (options.resume && (progress.provinces[name] === 'done' || fs.existsSync(provinceFile))) {
        progress.provinces[name] = 'done';
        tick(`↷ ${name}`);
        return;
      }
      try {
        const enwiki = enwikiSlug(provinceWiki.get(name));
        const viaSlug = enwiki ? await frTitleFromEnwiki(enwiki, options.rate) : null;
        const exact = viaSlug ? null : await exactTitle(name, options.rate);
        const searched = viaSlug ?? exact ?? (await searchTitle(name, options.rate));
        const approximate = searched ? null : await wikidataSearch(name, options.rate);
        const title = searched ?? approximate?.title ?? null;
        if (!title) {
          progress.provinces[name] = 'unresolved';
          writeGzipIfChanged(path.join(PROVINCE_DIR, `${slug}.json.gz`), { status: 'unresolved', name });
          tick(`∅ ${name}`);
          return;
        }
        const article = await fetchArticle(title, options.rate);
        if (!article) {
          progress.provinces[name] = 'unresolved';
          tick(`∅ ${name}`);
          return;
        }
        const events = options.events && article.qid
          ? await fetchEvents(article.qid, name, options.rate)
          : [];
        const result = writeGzipIfChanged(path.join(PROVINCE_DIR, `${slug}.json.gz`), {
          status: 'ok',
          name,
          slug,
          wiki: { title: article.title, url: `https://fr.wikipedia.org/wiki/${encodeURIComponent(article.title.replace(/ /g, '_'))}`, license: 'CC BY-SA 4.0' },
          // « approximate » : trouvé par recherche Wikidata, pas par titre exact.
          resolution: approximate ? 'approximate' : 'exact',
          qid: article.qid,
          intro: article.intro,
          sections: article.sections,
          events,
        });
        manifestFiles.push({ kind: 'province', key: name, slug, sha: result.sha, bytes: result.bytes });
        progress.provinces[name] = 'done';
        tick(`${result.changed ? '✓' : '='} ${name}`);
      } catch (error) {
        progress.provinces[name] = 'failed';
        process.stderr.write(`  ✗ ${name}: ${String(error)}\n`);
        tick(`✗ ${name}`);
      }
    });
  }

  if (options.only !== 'provinces') {
    await mapLimit(entities, options.concurrency, async (entry) => {
      const entityFile = path.join(ENTITY_DIR, `${kindFile(entry.kind)}-${entry.slug}.json.gz`);
      if (options.resume && (progress.entities[entry.key] === 'done' || fs.existsSync(entityFile))) {
        progress.entities[entry.key] = 'done';
        tick(`↷ ${entry.key}`);
        return;
      }
      try {
        const viaSlug = entry.enwiki ? await frTitleFromEnwiki(entry.enwiki, options.rate) : null;
        const title = viaSlug ?? (await exactTitle(entry.name, options.rate));
        if (!title) {
          progress.entities[entry.key] = 'unresolved';
          tick(`∅ ${entry.key}`);
          return;
        }
        const article = await fetchArticle(title, options.rate);
        if (!article) {
          progress.entities[entry.key] = 'unresolved';
          tick(`∅ ${entry.key}`);
          return;
        }
        const fileSlug = `${kindFile(entry.kind)}-${entry.slug}`;
        const result = writeGzipIfChanged(path.join(ENTITY_DIR, `${fileSlug}.json.gz`), {
          status: 'ok',
          kind: entry.kind,
          id: entry.id,
          name: entry.name,
          label: article.title,
          wiki: { title: article.title, url: `https://fr.wikipedia.org/wiki/${encodeURIComponent(article.title.replace(/ /g, '_'))}`, license: 'CC BY-SA 4.0' },
          qid: article.qid,
          intro: article.intro,
          sections: article.sections,
        });
        manifestFiles.push({ kind: 'entity', key: entry.key, slug: fileSlug, sha: result.sha, bytes: result.bytes });
        progress.entities[entry.key] = 'done';
        tick(`${result.changed ? '✓' : '='} ${entry.key}`);
      } catch (error) {
        progress.entities[entry.key] = 'failed';
        process.stderr.write(`  ✗ ${entry.key}: ${String(error)}\n`);
        tick(`✗ ${entry.key}`);
      }
    });
  }

  saveProgress(progress);

  const doneProvinces = Object.values(progress.provinces).filter((value) => value === 'done').length;
  const doneEntities = Object.values(progress.entities).filter((value) => value === 'done').length;
  const bytes = manifestFiles.reduce((sum, file) => sum + file.bytes, 0);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const manifest = {
    version: CORPUS_VERSION,
    builtAt: new Date().toISOString(),
    counts: {
      provinces: provinces.length,
      entities: entities.length,
      provincesResolved: doneProvinces,
      entitiesResolved: doneEntities,
    },
    bytes,
    index: buildIndex(manifestFiles),
    files: manifestFiles
      .map(({ kind, slug, sha, bytes: size }) => ({ kind, slug, sha, bytes: size }))
      .sort((a, b) => `${a.kind}:${a.slug}`.localeCompare(`${b.kind}:${b.slug}`)),
  };
  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 1)}\n`);

  process.stdout.write(
    `terminé : ${String(doneProvinces)} provinces, ${String(doneEntities)} entités, `
    + `${(bytes / 1048576).toFixed(1)} Mo gz\n`,
  );
}

void main();
