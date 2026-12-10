#!/usr/bin/env node
/**
 * Fabrique l'article français d'un bloc de parcours.
 *
 * Pour chaque bloc : on retient la version la plus fournie toutes langues
 * mesurées (`pick-parcours-lang.mjs`), on récupère son rendu HTML, on en extrait
 * les titres, les paragraphes, les listes et les figures, puis on traduit le
 * texte en français. Les images et les tableaux sont conservés tels quels : ils
 * portent une part du savoir (cartes, plans, photographies).
 *
 * Sorties :
 *   public/parcours/<slug>/articles/<id>.json   article affiché (français)
 *   .cache/parcours/<id>.fr.txt                 texte français pour la curation
 *   .cache/parcours/<id>.source.txt             texte d'origine, pour preuve
 *
 * La traduction est mise en cache paragraphe par paragraphe : le script est
 * reprenable et ne retraduit jamais deux fois la même phrase.
 *
 * Usage :
 *   node scripts/build-parcours-articles.mjs <slug> [--only id,id] [--limit N]
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { translate } from './translate-fr.mjs';

const UA = 'Vectemporel-parcours/1.0 (https://github.com/Tasour/vectemporel)';
const CACHE = path.join('.cache', 'parcours');

const slug = process.argv[2];
if (!slug) {
  console.error('usage : node scripts/build-parcours-articles.mjs <slug> [--only id,id] [--limit N]');
  process.exit(1);
}
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > 0 ? new Set(process.argv[onlyArg + 1].split(',')) : null;
const limitArg = process.argv.indexOf('--limit');
const limit = limitArg > 0 ? Number(process.argv[limitArg + 1]) : 0;

/** Sections qui n'apprennent rien au lecteur du cours. */
const NOISE = /^(Notes et références|Références|Bibliographie|Voir aussi|Liens externes|Sources|Annexes|Articles connexes|Portail|Catégories|Dans la culture populaire)/iu;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Rend le HTML de Wikipédia en blocs ordonnés : titres, paragraphes, listes,
 * figures et tableaux. Aucune heuristique sur le sens : on suit le document.
 */
export function blocksOf(html) {
  const dom = new JSDOM(`<body>${html}</body>`);
  const doc = dom.window.document;
  const root = doc.querySelector('.mw-parser-output') ?? doc.body;
  const blocks = [];
  let skip = false;

  for (const node of [...root.children]) {
    const tag = node.tagName.toLowerCase();
    const text = (node.textContent ?? '').replace(/\s+/gu, ' ').trim();

    if (/^h[2-4]$/u.test(tag)) {
      skip = NOISE.test(text);
      if (!skip && text) blocks.push({ h: text });
      continue;
    }
    if (skip) continue;

    if (tag === 'p') {
      if (text.length >= 60) blocks.push({ p: text });
      continue;
    }
    if (tag === 'ul' || tag === 'ol') {
      const items = [...node.querySelectorAll(':scope > li')]
        .map((li) => (li.textContent ?? '').replace(/\s+/gu, ' ').trim())
        .filter((item) => item.length >= 20);
      if (items.length) blocks.push({ list: items.slice(0, 12) });
      continue;
    }
    if (tag === 'figure' || tag === 'table' || node.classList.contains('thumb')) {
      blocks.push({ html: node.outerHTML });
      continue;
    }
    if (tag === 'div' || tag === 'blockquote') {
      // Les encarts (citation, légende) portent parfois un paragraphe utile.
      const paragraph = node.querySelector('p');
      const inner = (paragraph?.textContent ?? '').replace(/\s+/gu, ' ').trim();
      if (inner.length >= 80) blocks.push({ p: inner });
    }
  }

  // Les sections de bruit voisines sont retirées : on garde tout le reste.
  return blocks;
}

async function fetchHtml(lang, title) {
  const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
  url.searchParams.set('action', 'parse');
  url.searchParams.set('format', 'json');
  url.searchParams.set('prop', 'text');
  url.searchParams.set('redirects', '1');
  url.searchParams.set('page', title);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { 'user-agent': UA } });
      if (response.ok) {
        const data = await response.json();
        const html = data?.parse?.text?.['*'];
        if (html) return { html, revid: data?.parse?.revid ?? null, title: data?.parse?.title ?? title };
      }
      if (response.status === 404) return null;
    } catch {
      // réseau : on retente
    }
    await sleep(1_000 * attempt);
  }
  return null;
}

const parcours = JSON.parse(await readFile(path.join('content', 'parcours', `${slug}.json`), 'utf8'));
const all = [];
for (const module of parcours.modules) {
  for (const chapter of module.chapters) {
    for (const axis of chapter.axes) {
      for (const block of axis.blocks) all.push(block);
    }
  }
}
let targets = only ? all.filter((b) => only.has(b.id)) : all;
if (limit > 0) targets = targets.slice(0, limit);

const outDir = path.join('public', 'parcours', slug, 'articles');
await mkdir(outDir, { recursive: true });
await mkdir(CACHE, { recursive: true });

let done = 0;
const failures = [];

for (const block of targets) {
  const blocksPath = path.join(CACHE, `${block.id}.blocks.json`);
  let blocks;
  let revid = null;
  let sourceText = '';

  try {
    const cached = JSON.parse(await readFile(blocksPath, 'utf8'));
    blocks = cached.blocks;
    revid = cached.revid ?? null;
    sourceText = cached.source ?? '';
  } catch {
    const page = await fetchHtml(block.lang, block.title);
    if (!page) {
      failures.push({ id: block.id, reason: `page introuvable (${block.lang}:${block.title})` });
      console.log(`  ✗ ${block.id} : page introuvable`);
      continue;
    }
    blocks = blocksOf(page.html);
    revid = page.revid;
    sourceText = blocks.map((b) => (b.h ?? b.p ?? (b.list ?? []).join('\n') ?? '')).join('\n');
    await writeFile(blocksPath, JSON.stringify({ revid, source: sourceText, blocks }));
    await writeFile(path.join(CACHE, `${block.id}.source.txt`), `${sourceText}\n`);
  }

  // Traduction : titres, paragraphes et items de liste. Les figures et tableaux
  // passent tels quels (leurs légendes sont dans le HTML d'origine).
  const translated = [];
  for (const item of blocks) {
    if (item.html) {
      translated.push({ html: item.html });
      continue;
    }
    if (item.h) {
      translated.push({ h: await translate(block.lang, item.h) });
      continue;
    }
    if (item.p) {
      translated.push({ p: await translate(block.lang, item.p) });
      continue;
    }
    if (item.list) {
      const list = [];
      for (const entry of item.list) list.push(await translate(block.lang, entry));
      translated.push({ list });
    }
  }

  const payload = {
    id: block.id,
    lang: block.lang,
    title: block.title,
    frTitle: block.frTitle ?? null,
    url: `https://${block.lang}.wikipedia.org/wiki/${encodeURIComponent(block.title.replace(/ /gu, '_'))}`,
    revid,
    translated: block.lang !== 'fr',
    fetchedAt: new Date().toISOString(),
    bytes: Buffer.byteLength(sourceText),
    hash: createHash('sha1').update(sourceText).digest('hex').slice(0, 12),
    blocks: translated,
  };
  await writeFile(path.join(outDir, `${block.id}.json`), `${JSON.stringify(payload)}\n`);

  // Texte français pour la curation et le validateur de quizz.
  const frText = translated
    .map((item) => {
      if (item.h) return `\n## ${item.h}\n`;
      if (item.p) return item.p;
      if (item.list) return item.list.map((entry) => `- ${entry}`).join('\n');
      return '';
    })
    .filter(Boolean)
    .join('\n');
  await writeFile(path.join(CACHE, `${block.id}.fr.txt`), `${frText}\n`);

  done += 1;
  console.log(`. ${block.id} (${block.lang}, ${String(translated.length)} blocs, ${String(frText.length)} o fr)`);
}

console.log(`\n${String(done)}/${String(targets.length)} articles publiés · ${String(failures.length)} échec(s)`);
for (const failure of failures) console.log(`  - ${failure.id} : ${failure.reason}`);
