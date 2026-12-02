/**
 * Corpus de recherche v2 : langue la plus riche, contenu complet (texte,
 * images, liens), traduction locale en français via Argos.
 *
 *   npx tsx scripts/build-research.ts --limit 20
 *   npx tsx scripts/build-research.ts --resume --rate 2
 *
 * Le pont de traduction est un processus Python persistant
 * (`scripts/translate/argos_bridge.py`) alimenté en JSONL.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'public/research');
const CACHE_DIR = path.join(ROOT, 'research/.cache');
const PROVINCE_DIR = path.join(OUT_DIR, 'provinces');
const ENTITY_DIR = path.join(OUT_DIR, 'entities');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const PROGRESS = path.join(CACHE_DIR, 'progress.json');
const METADATA_CACHE = path.join(CACHE_DIR, 'metadata.json');
const TRANSLATION_CACHE = path.join(CACHE_DIR, 'translations.jsonl');
const LINKS_CACHE = path.join(CACHE_DIR, 'sitelinks.json');

const MIRROR = 'https://tasour.github.io/vectemporel/api/v1';
const MIRROR_METADATA = `${MIRROR}/raw/metadata_type_g_f_provinces_ruler_culture_religion_capital_province_religionGeneral.json`;
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const USER_AGENT = 'Vectemporel-research/2.0 (https://github.com/tasour/vectemporel; corpus build)';
const CORPUS_VERSION = 2;
const ARGOS_PYTHON = process.env['ARGOS_PYTHON'] ?? '/var/tmp/argos-venv/bin/python';
const ARGOS_BRIDGE = path.join(ROOT, 'scripts/translate/argos_bridge.py');

/** Langues candidates : les plus riches, plus les aires historiques du jeu. */
const CANDIDATE_LANGUAGES = [
  'fr', 'en', 'de', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'tr', 'fa', 'ar',
  'he', 'el', 'sv', 'da', 'nb', 'fi', 'cs', 'hu', 'ro', 'ja', 'zh', 'ko', 'hi', 'id', 'vi',
];

/** Plafonds de poids : au-delà, on tronque proprement. */
const MAX_BLOCKS = 220;
const MAX_CHARS = 18_000;
const MAX_IMAGES = 8;

type Options = {
  limit: number;
  only: 'all' | 'provinces' | 'entities';
  resume: boolean;
  concurrency: number;
  rate: number;
  events: boolean;
  manifestOnly: boolean;
  translate: boolean;
  force: boolean;
  max: number;
};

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
    rate: Number.parseFloat(get('--rate') ?? '2') || 2,
    events: !argv.includes('--no-events'),
    manifestOnly: argv.includes('--manifest-only'),
    translate: !argv.includes('--no-translate'),
    force: argv.includes('--force'),
    max: Number.parseInt(get('--max') ?? '0', 10) || 0,
  };
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/* ------------------------------------------------------------------ */
/* Réseau                                                              */
/* ------------------------------------------------------------------ */

let nextSlot = 0;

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
  const timer = setTimeout(() => { controller.abort(); }, 25_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    const body = await response.text();
    if (response.status === 429 || !body.trimStart().startsWith('{')) {
      if (attempt < 4) {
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
/* Pont de traduction Argos                                            */
/* ------------------------------------------------------------------ */

class Translator {
  private process: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<string, (value: string) => void>();
  private buffer = '';
  private counter = 0;

  constructor(private readonly enabled: boolean) {}

  private start(): void {
    if (!this.enabled || this.process) return;
    this.process = spawn(ARGOS_PYTHON, [ARGOS_BRIDGE], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.process.stdout.setEncoding('utf8');
    this.process.stderr.on('data', (chunk: Buffer) => {
      process.stderr.write(`  [argos] ${chunk.toString().trim()}\n`);
    });
    this.process.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let index = this.buffer.indexOf('\n');
      while (index >= 0) {
        const line = this.buffer.slice(0, index).trim();
        this.buffer = this.buffer.slice(index + 1);
        if (line) {
          try {
            const answer = JSON.parse(line) as { id?: string; text?: string; error?: string };
            const resolve = answer.id ? this.pending.get(answer.id) : undefined;
            if (answer.id && resolve) {
              this.pending.delete(answer.id);
              resolve(answer.text ?? '');
            }
          } catch {
            // ligne illisible : ignorée
          }
        }
        index = this.buffer.indexOf('\n');
      }
    });
  }

  async translate(text: string, lang: string): Promise<string> {
    if (!this.enabled || lang === 'fr' || !text.trim()) return text;
    this.start();
    if (!this.process) return text;
    const key = `${lang}\u0000${text}`;
    const cached = translationCache.get(key);
    if (cached !== undefined) return cached;

    const id = `t${String(this.counter)}`;
    this.counter += 1;
    const promise = new Promise<string>((resolve) => {
      this.pending.set(id, (value) => {
        translationCache.set(key, value);
        translationLog.write(`${JSON.stringify({ lang, source: text, translated: value })}\n`);
        resolve(value);
      });
    });
    this.process.stdin.write(`${JSON.stringify({ id, lang, text })}\n`);
    return promise;
  }

  close(): void {
    this.process?.stdin.end();
    this.process?.kill();
  }
}

const translationCache = new Map<string, string>();
let translationLog: fs.WriteStream = fs.createWriteStream(TRANSLATION_CACHE, { flags: 'a' });

function loadTranslationCache(): void {
  if (!fs.existsSync(TRANSLATION_CACHE)) return;
  for (const line of fs.readFileSync(TRANSLATION_CACHE, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as { lang: string; source: string; translated: string };
      translationCache.set(`${entry.lang}\u0000${entry.source}`, entry.translated);
    } catch {
      // ligne partielle après interruption : ignorée
    }
  }
}

/* ------------------------------------------------------------------ */
/* Résolution et sélection de langue                                   */
/* ------------------------------------------------------------------ */

interface Sitelinks {
  sitelinks?: Record<string, { title?: string }>;
}

async function sitelinks(ids: string, rate: number): Promise<Record<string, { title?: string }>> {
  const filter = CANDIDATE_LANGUAGES.map((lang) => `${lang}wiki`).join('|');
  const url = `${WIKIDATA_API}?action=wbgetentities&format=json&props=sitelinks&ids=${ids}&sitefilter=${filter}`;
  const payload = (await fetchJson(url, rate)) as { entities?: Record<string, Sitelinks> };
  return Object.values(payload.entities ?? {})[0]?.sitelinks ?? {};
}

interface Lengths {
  query?: {
    pages?: Record<string, { title?: string; length?: number; missing?: string }>;
    normalized?: { from?: string; to?: string }[];
    redirects?: { from?: string; to?: string }[];
  };
}

/**
 * Longueurs en octets d'un lot de titres, dans une langue donnée.
 *
 * Le médiawiki renvoie le titre *après* normalisation et redirection : on
 * reconstruit la correspondance pour rendre la longueur sous le titre demandé,
 * sinon la comparaison entre langues porterait sur des titres introuvables.
 */
async function lengths(lang: string, titles: string[], rate: number): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=info&titles=${encodeURIComponent(titles.join('|'))}`;
  const payload = (await fetchJson(url, rate)) as Lengths;
  const pages = payload.query?.pages ?? {};

  const byTitle = new Map<string, { length?: number; missing?: string }>();
  for (const page of Object.values(pages)) {
    if (page.title) byTitle.set(page.title, page);
  }

  // Chaîne demandé → normalisé → redirigé.
  const forward = new Map<string, string>();
  for (const entry of payload.query?.normalized ?? []) {
    if (entry.from && entry.to) forward.set(entry.from, entry.to);
  }
  for (const entry of payload.query?.redirects ?? []) {
    if (entry.from && entry.to) forward.set(entry.from, entry.to);
  }

  for (const original of titles) {
    let current = original;
    for (let hop = 0; hop < 4; hop += 1) {
      const next = forward.get(current);
      if (!next || next === current) break;
      current = next;
    }
    const page = byTitle.get(current);
    if (page && page.missing === undefined) result.set(original, page.length ?? 0);
  }
  return result;
}

/** Titres candidats d'un item, par langue (borné aux langues du jeu). */
function candidateTitles(links: Record<string, { title?: string }>): Record<string, string> {
  const titles: Record<string, string> = {};
  for (const lang of CANDIDATE_LANGUAGES) {
    const title = links[`${lang}wiki`]?.title;
    if (typeof title === 'string' && title.length > 0) titles[lang] = title;
  }
  return titles;
}

/* ------------------------------------------------------------------ */
/* Extraction en blocs                                                 */
/* ------------------------------------------------------------------ */

type Run = { t: string; href?: string };
type Block =
  | { t: 'h2'; text: string }
  | { t: 'p'; runs: Run[] }
  | { t: 'ul'; items: Run[][] }
  | { t: 'img'; src: string; alt?: string; caption?: string; href?: string };

const DROP_SELECTORS = [
  'style', 'script', 'sup.reference', '.references', '.reflist', '.navbox', '.navbox-styles',
  '.vertical-navbox', '.mw-editsection', '.mw-jump-link', '.printfooter', '.catlinks',
  '#toc', '.toc', '.metadata', '.ambox', '.hatnote', '.side-box', '.sistersitebox',
  '.mw-empty-elt', 'table', '.gallery', '.thumbcaption .magnify', '.mw-cite-backlink',
].join(',');

const DROP_SECTIONS = /^(notes|références|references|voir aussi|liens externes|bibliographie|sources|annexes|galerie|palette)/i;

function absoluteUrl(href: string, lang: string): string {
  if (href.startsWith('http')) return href;
  if (href.startsWith('//')) return `https:${href}`;
  if (href.startsWith('/wiki/')) return `https://${lang}.wikipedia.org${href}`;
  return href;
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').replace(/\[\d+\]/g, '').trim();
}

/** Convertit le HTML d'un article en blocs compacts. */
export function toBlocks(html: string, lang: string): { blocks: Block[]; chars: number; images: number } {
  const dom = new JSDOM(`<body>${html}</body>`);
  const doc = dom.window.document;
  for (const node of Array.from(doc.querySelectorAll(DROP_SELECTORS))) node.remove();

  const blocks: Block[] = [];
  let chars = 0;
  let images = 0;
  let skip = false;

  const runsOf = (element: Element): Run[] => {
    const runs: Run[] = [];
    const visit = (node: Node): void => {
      if (node.nodeType === 3) {
        const text = cleanText(node.textContent ?? '');
        if (text) runs.push({ t: text });
        return;
      }
      if (node.nodeType !== 1) return;
      const element2 = node as Element;
      if (element2.tagName === 'A') {
        const href = element2.getAttribute('href') ?? '';
        const text = cleanText(element2.textContent ?? '');
        if (!text) return;
        if (href.startsWith('/wiki/')) runs.push({ t: text, href: absoluteUrl(href, lang) });
        else runs.push({ t: text });
        return;
      }
      if (element2.tagName === 'BR') return;
      for (const child of Array.from(element2.childNodes)) visit(child);
    };
    for (const child of Array.from(element.childNodes)) visit(child);
    return runs;
  };

  const roots = Array.from(doc.body.children);
  const walk = (element: Element): void => {
    const tag = element.tagName.toLowerCase();
    if (tag === 'h2' || tag === 'h3') {
      const text = cleanText(element.textContent ?? '');
      if (text) {
        skip = DROP_SECTIONS.test(text);
        if (!skip) blocks.push({ t: 'h2', text });
      }
      return;
    }
    if (skip) return;
    if (tag === 'p') {
      const runs = runsOf(element);
      const text = runs.map((run) => run.t).join(' ');
      if (text.length > 40) {
        blocks.push({ t: 'p', runs });
        chars += text.length;
      }
      return;
    }
    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(element.querySelectorAll(':scope > li')).map((li) => runsOf(li)).filter((item) => item.length > 0);
      if (items.length > 0 && items.length <= 12) {
        blocks.push({ t: 'ul', items });
        chars += items.reduce((sum, item) => sum + item.map((run) => run.t).join(' ').length, 0);
      }
      return;
    }
    if (tag === 'figure' || (tag === 'div' && /thumb|figure/.test(element.className))) {
      const img = element.querySelector('img');
      if (img && images < MAX_IMAGES) {
        const source = img.getAttribute('src') ?? '';
        if (source.startsWith('//') || source.startsWith('https://upload')) {
          const caption = cleanText(element.querySelector('figcaption')?.textContent ?? '');
          blocks.push({
            t: 'img',
            src: absoluteUrl(source, lang),
            ...(img.getAttribute('alt') ? { alt: cleanText(img.getAttribute('alt') ?? '') } : {}),
            ...(caption ? { caption } : {}),
          });
          images += 1;
        }
      }
      return;
    }
    for (const child of Array.from(element.children)) walk(child);
  };

  for (const root of roots) walk(root);
  return { blocks, chars, images };
}

async function parseArticle(lang: string, title: string, rate: number): Promise<string | null> {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=parse&format=json&prop=text&redirects=1&page=${encodeURIComponent(title)}`;
  const payload = (await fetchJson(url, rate)) as { parse?: { text?: { '*': string } } };
  return payload.parse?.text?.['*'] ?? null;
}

/* ------------------------------------------------------------------ */
/* Traduction des blocs                                                */
/* ------------------------------------------------------------------ */

const MARK = '\u0001';

/**
 * Traduit un paragraphe d'un bloc : les fragments liés sont marqués, la phrase
 * entière part au traducteur (contexte conservé), puis les marqueurs sont
 * ré-affectés aux liens. Si le traducteur perd un marqueur, on retombe sur une
 * traduction fragment par fragment.
 */
async function translateRuns(runs: Run[], lang: string, translator: Translator): Promise<Run[]> {
  const links: string[] = [];
  const payload = runs
    .map((run) => {
      if (!run.href) return run.t.trim();
      links.push(run.href);
      return `${MARK}${run.t.trim()}${MARK}`;
    })
    .join(' ')
    .replace(/\s+/g, ' ');

  const translated = await translator.translate(payload, lang);
  const parts = translated.split(MARK);
  // Marqueurs pairs → fragments index pairs : texte, lien, texte, lien…
  if (parts.length === links.length * 2 + 1) {
    const out: Run[] = [];
    parts.forEach((part, index) => {
      if (index % 2 === 0) {
        const text = part.trim();
        if (text) out.push({ t: text });
      } else {
        const href = links[(index - 1) / 2];
        const text = part.trim();
        if (text) out.push(href ? { t: text, href } : { t: text });
      }
    });
    return out;
  }

  const fallback: Run[] = [];
  for (const run of runs) {
    const text = await translator.translate(run.t, lang);
    fallback.push(run.href ? { t: text, href: run.href } : { t: text });
  }
  return fallback;
}

async function translateBlocks(blocks: Block[], lang: string, translator: Translator): Promise<Block[]> {
  if (lang === 'fr') return blocks;
  const out: Block[] = [];
  for (const block of blocks) {
    if (block.t === 'h2') {
      out.push({ t: 'h2', text: await translator.translate(block.text, lang) });
      continue;
    }
    if (block.t === 'p') {
      out.push({ t: 'p', runs: await translateRuns(block.runs, lang, translator) });
      continue;
    }
    if (block.t === 'ul') {
      const items: Run[][] = [];
      for (const item of block.items) {
        items.push(await translateRuns(item, lang, translator));
      }
      out.push({ t: 'ul', items });
      continue;
    }
    out.push(block);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Écriture                                                            */
/* ------------------------------------------------------------------ */

function saveGzip(file: string, value: unknown): { sha: string; bytes: number } {
  const json = `${JSON.stringify(value)}\n`;
  const buffer = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 });
  const sha = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12);
  if (!(fs.existsSync(file) && fs.readFileSync(file).equals(buffer))) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, file);
  }
  return { sha, bytes: buffer.length };
}

type Progress = { provinces: Record<string, string>; entities: Record<string, string> };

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

function enwikiSlug(raw: string | undefined): string | null {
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

async function qidFromEnwiki(slug: string, rate: number): Promise<string | null> {
  const url = `${WIKIDATA_API}?action=wbgetentities&format=json&redirects=yes&props=sitelinks&sitefilter=enwiki&sites=enwiki&titles=${encodeURIComponent(slug)}`;
  const payload = (await fetchJson(url, rate)) as { entities?: Record<string, unknown> };
  const id = Object.keys(payload.entities ?? {})[0];
  return id && id !== '-1' ? id : null;
}

/* ------------------------------------------------------------------ */
/* Boucle principale                                                   */
/* ------------------------------------------------------------------ */

async function mapLimit<T>(items: T[], limit: number, worker: (item: T, index: number) => Promise<void>): Promise<void> {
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

function buildIndex(files: { kind: string; key: string; slug: string }[]): { provinces: Record<string, string>; entities: Record<string, string> } {
  const provinces: Record<string, string> = {};
  const entities: Record<string, string> = {};
  for (const file of files) {
    if (file.kind === 'province') provinces[file.key] = file.slug;
    else entities[file.key] = file.slug;
  }
  return { provinces, entities };
}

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
        key = kind === 'province' ? (parsed.name ?? slug) : `${parsed.kind ?? ''}:${parsed.id ?? ''}`;
      } catch {
        key = slug;
      }
      files.push({ kind, key, slug, sha: crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12), bytes: buffer.length });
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
    },
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    index: buildIndex(files),
    files: files.map(({ kind, slug, sha, bytes }) => ({ kind, slug, sha, bytes })),
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest)}\n`);
  process.stdout.write(`manifeste reconstruit : ${String(files.length)} fichiers, ${(manifest.bytes / 1048576).toFixed(1)} Mo gz\n`);
}

interface ItemRef {
  kind: 'province' | 'entity';
  key: string;
  name: string;
  enwiki: string;
  slug: string;
  extra: Record<string, unknown>;
}

type LinkEntry = { qid: string | null; titles: Record<string, string> };

/**
 * Un fichier est à jour s'il contient des blocs structurés (corpus v2). Les
 * fichiers de la v1 (texte simple) sont donc régénérés automatiquement.
 */
function isCorpusV2(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  try {
    return zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').includes('"blocks"');
  } catch {
    return false;
  }
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value)}\n`);
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

/**
 * Trois passes, parce que la sélection de langue coûte cher :
 *   A. QID + sitelinks (2 requêtes par item, mises en cache disque) ;
 *   B. longueurs par langue, par lots de 50 titres (28 langues × items/50) ;
 *   C. extraction + traduction + écriture, uniquement pour la langue gagnante.
 */
async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.manifestOnly) {
    rebuildManifest();
    return;
  }

  loadTranslationCache();
  const translator = new Translator(options.translate);
  const metadata = await loadMetadata(options.rate);

  const provinceWiki = new Map<string, string>();
  const provinceNames: string[] = [];
  for (const feature of metadata.provinces?.features ?? []) {
    const name = feature.properties?.name;
    if (!name) continue;
    provinceNames.push(name);
    const slug = enwikiSlug(feature.properties?.wikiUrl);
    if (slug) provinceWiki.set(name, slug);
  }

  const entityEntries: { key: string; kind: string; id: string; name: string; enwiki: string; slug: string }[] = [];
  for (const kind of ['ruler', 'culture', 'religion', 'religionGeneral'] as const) {
    for (const [id, value] of Object.entries(metadata[kind] ?? {})) {
      entityEntries.push({
        key: `${kind}:${id}`,
        kind,
        id,
        name: value[0] || id,
        enwiki: enwikiSlug(value[2]) ?? '',
        slug: `${kind === 'religionGeneral' ? 'foi' : kind}-${slugify(value[2] || value[0] || id)}`,
      });
    }
  }

  const provinceItems: ItemRef[] = provinceNames.map((name) => ({
    kind: 'province',
    key: name,
    name,
    enwiki: provinceWiki.get(name) ?? '',
    slug: slugify(name),
    extra: {},
  }));
  const entityItems: ItemRef[] = entityEntries.map((entry) => ({
    kind: 'entity',
    key: entry.key,
    name: entry.name,
    enwiki: entry.enwiki,
    slug: entry.slug,
    extra: { kind: entry.kind, id: entry.id },
  }));

  let items: ItemRef[] = [];
  if (options.only !== 'entities') items = items.concat(provinceItems);
  if (options.only !== 'provinces') items = items.concat(entityItems);
  if (options.limit > 0) items = items.slice(0, options.limit);

  const progress = options.resume ? readProgress() : { provinces: {}, entities: {} };
  const files: { kind: 'province' | 'entity'; key: string; slug: string; sha: string; bytes: number }[] = [];

  let pending = items.filter((item) => {
    if (options.force) return true;
    const file = path.join(item.kind === 'province' ? PROVINCE_DIR : ENTITY_DIR, `${item.slug}.json.gz`);
    return !isCorpusV2(file);
  });
  if (options.max > 0 && pending.length > options.max) pending = pending.slice(0, options.max);
  process.stdout.write(`corpus v${String(CORPUS_VERSION)} — ${String(items.length)} items, ${String(pending.length)} à produire\n`);

  /* ---- Passe A : QID + sitelinks ---- */
  const links = readJson<Record<string, LinkEntry>>(LINKS_CACHE, {});
  const toResolve = pending.filter((item) => !links[item.key]);
  let resolved = 0;
  await mapLimit(toResolve, options.concurrency, async (item) => {
    try {
      const qid = item.enwiki ? await qidFromEnwiki(item.enwiki, options.rate) : null;
      const sl = qid ? await sitelinks(qid, options.rate) : {};
      links[item.key] = { qid, titles: candidateTitles(sl) };
    } catch {
      links[item.key] = { qid: null, titles: {} };
    }
    resolved += 1;
    if (resolved % 50 === 0) {
      writeJson(LINKS_CACHE, links);
      process.stdout.write(`  sitelinks ${String(resolved)}/${String(toResolve.length)}\n`);
    }
  });
  writeJson(LINKS_CACHE, links);

  /* ---- Passe B : longueurs par langue, par lots de 50 ---- */
  const lengthsFile = path.join(CACHE_DIR, 'lengths.json');
  const sizes = readJson<Record<string, Record<string, number>>>(lengthsFile, {});
  for (const lang of CANDIDATE_LANGUAGES) {
    const bucket = (sizes[lang] ??= {});
    const titles = [...new Set(items.map((item) => links[item.key]?.titles[lang]).filter((title): title is string => typeof title === 'string'))]
      .filter((title) => bucket[title] === undefined);
    if (titles.length === 0) continue;
    for (const batch of chunk(titles, 50)) {
      try {
        const measured = await lengths(lang, batch, options.rate);
        for (const [title, bytes] of measured) bucket[title] = bytes;
      } catch {
        // langue indisponible : on ignore
      }
    }
    writeJson(lengthsFile, sizes);
    process.stdout.write(`  longueurs ${lang} : ${String(Object.keys(bucket).length)}\n`);
  }

  /* ---- Passe C : extraction, traduction, écriture ---- */
  let done = 0;
  await mapLimit(pending, options.concurrency, async (item) => {
    const dir = item.kind === 'province' ? PROVINCE_DIR : ENTITY_DIR;
    const file = path.join(dir, `${item.slug}.json.gz`);
    try {
      const entry = links[item.key] ?? { qid: null, titles: {} };
      let best: { lang: string; title: string; bytes: number } | null = null;
      for (const [lang, title] of Object.entries(entry.titles)) {
        const bytes = sizes[lang]?.[title] ?? 0;
        if (!best || bytes > best.bytes) best = { lang, title, bytes };
      }

      if (!best) {
        saveGzip(file, { status: 'unresolved', name: item.name, ...item.extra });
        progress[item.kind === 'province' ? 'provinces' : 'entities'][item.key] = 'unresolved';
        done += 1;
        if (done % 5 === 0) process.stdout.write(`  ${String(done)}/${String(pending.length)} ∅ ${item.name}\n`);
        return;
      }

      const html = await parseArticle(best.lang, best.title, options.rate);
      if (!html) {
        saveGzip(file, { status: 'unresolved', name: item.name, ...item.extra });
        progress[item.kind === 'province' ? 'provinces' : 'entities'][item.key] = 'unresolved';
        done += 1;
        return;
      }

      // Titre affiché : le titre français exact quand il existe, sinon une
      // traduction du titre (les titres sont des noms propres courts).
      const frTitle = entry.titles['fr'];
      const displayTitle = best.lang === 'fr'
        ? best.title
        : (frTitle ?? await translator.translate(best.title, best.lang));
      const frenchAlternative = best.lang !== 'fr' && frTitle
        ? { title: frTitle, url: `https://fr.wikipedia.org/wiki/${encodeURIComponent(frTitle.replace(/ /g, '_'))}`, bytes: sizes['fr']?.[frTitle] ?? 0 }
        : null;

      const extracted = toBlocks(html, best.lang);
      const truncated = extracted.chars > MAX_CHARS;
      const blocks = await translateBlocks(extracted.blocks.slice(0, MAX_BLOCKS), best.lang, translator);

      const result = saveGzip(file, {
        status: 'ok',
        name: item.name,
        slug: item.slug,
        displayTitle,
        ...item.extra,
        source: {
          lang: best.lang,
          title: best.title,
          url: `https://${best.lang}.wikipedia.org/wiki/${encodeURIComponent(best.title.replace(/ /g, '_'))}`,
          bytes: best.bytes,
        },
        translated: best.lang !== 'fr',
        ...(frenchAlternative ? { frenchAlternative } : {}),
        ...(best.lang !== 'fr' ? { translation: { engine: 'argos', via: 'en', quality: 'automatique' } } : {}),
        truncated,
        blocks,
      });
      files.push({ kind: item.kind, key: item.key, slug: item.slug, sha: result.sha, bytes: result.bytes });
      progress[item.kind === 'province' ? 'provinces' : 'entities'][item.key] = 'done';
      done += 1;
      if (done % 5 === 0 || done === pending.length) {
        process.stdout.write(`  ${String(done)}/${String(pending.length)} ${best.lang} ${item.name}\n`);
        saveProgress(progress);
      }
    } catch (error) {
      progress[item.kind === 'province' ? 'provinces' : 'entities'][item.key] = 'failed';
      process.stderr.write(`  ✗ ${item.name}: ${String(error)}\n`);
      done += 1;
    }
  });

  translator.close();
  translationLog.end();
  saveProgress(progress);
  rebuildManifest();
  process.stdout.write(`terminé : ${String(files.length)} fichiers écrits\n`);
}

void main();
