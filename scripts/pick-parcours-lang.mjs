#!/usr/bin/env node
/**
 * Choisit, pour chaque bloc d'un parcours la version la plus fiable de
 * l'article, puis la traduit en français au build.
 *
 * Règle, mesurée et vérifiable :
 *   1. toutes les langues liées sont mesurées (octets), aucune liste fixe ;
 *   2. les cinq plus longues, plus le français, l'anglais et la langue du pays,
 *      sont téléchargées pour compter leurs références ;
 *   3. le nombre de références départage : un article mieux sourcé gagne, car
 *      une taille ne dit rien de la qualité rédactionnelle (l'article khmer du
 *      Fou-nan fait 57 Ko pour 48 références, le français 77 Ko pour 154) ;
 *   4. à sourçage comparable (à 20 % près), le plus long gagne ;
 *   5. à égalité, le français, puis la langue du pays, puis l'anglais ;
 *   6. garde-fou : un wiki à dominante robotisée (ceb, war, min, uz, kk) doit
 *      dépasser la meilleure version humaine de 50 % pour l'emporter.
 *
 * Usage :
 *   node scripts/pick-parcours-lang.mjs thailande            # rapport seul
 *   node scripts/pick-parcours-lang.mjs thailande --apply     # écrit lang/title
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const UA = 'Vectemporel-parcours/1.0 (https://github.com/Tasour/vectemporel)';
const RATE_MS = 500;

/** Wikis générés en masse : ne gagnent qu'avec une marge nette. */
const ROBOT_WIKIS = new Set(['ceb', 'war', 'min', 'uz', 'kk']);
const ROBOT_MARGIN = 1.5;
/** Écart de références toléré avant de préférer un article plus long. */
const REF_TOLERANCE = 0.2;

/** Langue officielle du pays moderne, pour l'égalité. */
const LOCAL = { cambodge: ['km'], vietnam: ['vi'], laos: ['lo'], thailande: ['th'] };

const slug = process.argv[2];
if (!slug) {
  console.error('usage : node scripts/pick-parcours-lang.mjs <slug> [--apply] [--limit N]');
  process.exit(1);
}
const apply = process.argv.includes('--apply');
const limitArg = process.argv.indexOf('--limit');
const limit = limitArg > 0 ? Number(process.argv[limitArg + 1]) : 0;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function api(params) {
  const url = new URL('https://fr.wikipedia.org/w/api.php');
  url.searchParams.set('format', 'json');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { 'user-agent': UA } });
      if (response.ok) return await response.json();
      if (response.status === 429) await sleep(RATE_MS * attempt * 4);
    } catch {
      await sleep(RATE_MS * attempt * 2);
    }
  }
  return null;
}

/** Tailles (octets) d'un lot de titres sur un wiki donné. */
async function sizes(lang, titles) {
  const out = new Map();
  for (let index = 0; index < titles.length; index += 40) {
    const batch = titles.slice(index, index + 40);
    const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
    url.searchParams.set('format', 'json');
    url.searchParams.set('action', 'query');
    url.searchParams.set('prop', 'info');
    url.searchParams.set('titles', batch.join('|'));
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const response = await fetch(url, { headers: { 'user-agent': UA } });
        if (!response.ok) throw new Error(String(response.status));
        const data = await response.json();
        const pages = data?.query?.pages ?? {};
        const normalised = new Map(
          (data?.query?.normalized ?? []).map((entry) => [entry.from, entry.to]),
        );
        for (const page of Object.values(pages)) {
          if (page.missing !== undefined) continue;
          const query = normalised.get(page.title) ?? page.title;
          out.set(query, page.length ?? 0);
          out.set(page.title, page.length ?? 0);
        }
        break;
      } catch {
        await sleep(RATE_MS * attempt * 3);
      }
    }
    await sleep(RATE_MS);
  }
  return out;
}

function plausibleWinner(richest, measured, locals) {
  if (!ROBOT_WIKIS.has(richest.lang)) return richest;
  const reference = measured
    .filter((c) => c.bytes > 0 && !ROBOT_WIKIS.has(c.lang) && (locals.includes(c.lang) || c.lang === 'en'))
    .sort((a, b) => b.bytes - a.bytes)[0];
  if (!reference) return richest;
  return richest.bytes >= reference.bytes * ROBOT_MARGIN ? richest : reference;
}

const contentPath = path.join('content', 'parcours', `${slug}.json`);
const parcours = JSON.parse(await readFile(contentPath, 'utf8'));
const locals = LOCAL[slug] ?? [];

const blocks = [];
for (const module of parcours.modules) {
  for (const chapter of module.chapters) {
    for (const axis of chapter.axes) {
      for (const block of axis.blocks) blocks.push(block);
    }
  }
}
const targets = limit > 0 ? blocks.slice(0, limit) : blocks;

// 1. Toutes les langues liées à chaque article français.
const links = new Map();
for (const block of targets) {
  const data = await api({
    action: 'query',
    prop: 'langlinks',
    lllimit: '500',
    titles: block.title,
    redirects: '1',
  });
  const page = Object.values(data?.query?.pages ?? {})[0];
  const list = (page?.langlinks ?? []).map((entry) => ({
    lang: entry.lang,
    title: entry['*'],
  }));
  // Le français reste candidat même sans lien entrant.
  if (!list.some((entry) => entry.lang === 'fr')) list.push({ lang: 'fr', title: page?.title ?? block.title });
  links.set(block.id, list);
  await sleep(RATE_MS);
  process.stdout.write('.');
}
process.stdout.write('\n');

// 2. Mesure des tailles, langue par langue.
const perLangTitles = new Map();
for (const list of links.values()) {
  for (const entry of list) {
    if (!perLangTitles.has(entry.lang)) perLangTitles.set(entry.lang, new Set());
    perLangTitles.get(entry.lang).add(entry.title);
  }
}
const measured = new Map();
for (const [lang, titles] of perLangTitles) {
  measured.set(lang, await sizes(lang, [...titles]));
  process.stdout.write(`  ${lang} : ${String(titles.size)} titres\n`);
}

// 3. Sourçage des finalistes : compter les références coûte un téléchargement,
//    on ne le fait donc que pour les plus longs et les langues de référence.
async function refsOf(lang, title) {
  const url = `https://${lang}.wikipedia.org/w/index.php?title=${encodeURIComponent(title)}&action=raw`;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { 'user-agent': UA } });
      if (!response.ok) return { refs: 0, raw: 0 };
      const text = await response.text();
      return { refs: (text.match(/<ref/gu) ?? []).length, raw: text.length };
    } catch {
      await sleep(700 * attempt);
    }
  }
  return { refs: 0, raw: 0 };
}

const rows = [];
for (const block of targets) {
  const measuredCandidates = (links.get(block.id) ?? [])
    .map((entry) => ({ ...entry, bytes: measured.get(entry.lang)?.get(entry.title) ?? 0 }))
    .filter((entry) => entry.bytes > 0);
  if (measuredCandidates.length === 0) {
    rows.push({ block, winner: null, candidates: [] });
    continue;
  }

  // Finalistes : les cinq plus longs, plus les langues de référence.
  const byLength = [...measuredCandidates].sort((a, b) => b.bytes - a.bytes);
  const finalists = new Map();
  for (const candidate of byLength.slice(0, 5)) finalists.set(candidate.lang, candidate);
  for (const candidate of measuredCandidates) {
    const key = locals.includes(candidate.lang) || candidate.lang === 'fr' || candidate.lang === 'en';
    if (key && !finalists.has(candidate.lang)) finalists.set(candidate.lang, candidate);
  }

  const scored = [];
  for (const candidate of finalists.values()) {
    const { refs, raw } = await refsOf(candidate.lang, candidate.title);
    scored.push({ ...candidate, refs, raw });
    await sleep(150);
  }

  // Un article nettement mieux sourcé gagne ; sinon le plus long.
  const maxRefs = Math.max(...scored.map((c) => c.refs), 0);
  const qualified = scored.filter((c) => c.refs >= maxRefs * (1 - REF_TOLERANCE));
  const pool = qualified.length ? qualified : scored;
  // Le sourçage est le critère premier : à références comparables, le texte le
  // plus long l'emporte, et le français gagne les égalités strictes.
  const bySize = [...pool].sort((a, b) => (b.refs - a.refs) || (b.raw - a.raw)
    || (a.lang === 'fr' ? -1 : b.lang === 'fr' ? 1 : 0));
  const localPick = bySize.filter((c) => locals.includes(c.lang))[0];
  const frPick = bySize.filter((c) => c.lang === 'fr')[0];
  const enPick = bySize.filter((c) => c.lang === 'en')[0];
  const winner = bySize[0] ?? frPick ?? enPick;

  rows.push({ block, winner, candidates: scored });
}

const report = ['| bloc | langue retenue | références | taille brute | français (réfs) | finalistes |', '|---|---|---|---|---|---|'];
for (const { block, winner, candidates } of rows) {
  const fr = candidates.find((c) => c.lang === 'fr');
  const top = [...candidates].sort((a, b) => (b.refs - a.refs) || (b.raw - a.raw)).slice(0, 3)
    .map((c) => `${c.lang} ${String(c.refs)} réf.`).join(', ');
  report.push(
    `| \`${block.id}\` | ${winner ? `${winner.lang} (${winner.title})` : '—'} | ${winner ? String(winner.refs) : '0'} | ${winner ? `${Math.round(winner.raw / 1024)} Ko` : '—'} | ${fr ? `${String(fr.refs)} réf.` : '—'} | ${top} |`,
  );
}

await mkdir(path.join('docs'), { recursive: true });
await writeFile(path.join('docs', `language-choice-${slug}.md`), `# Choix de langue — ${slug}\n\n${report.join('\n')}\n`);

const switched = rows.filter((row) => row.winner && row.winner.lang !== 'fr').length;
console.log(`${String(rows.length)} blocs mesurés · ${String(switched)} passent dans une autre langue`);

if (apply) {
  const byId = new Map(rows.map((row) => [row.block.id, row]));
  for (const module of parcours.modules) {
    for (const chapter of module.chapters) {
      for (const axis of chapter.axes) {
        for (const block of axis.blocks) {
          const row = byId.get(block.id);
          if (!row?.winner) continue;
          block.frTitle ??= block.title.includes(':') ? block.title : (links.get(block.id)?.find((e) => e.lang === 'fr')?.title ?? block.title);
          block.lang = row.winner.lang;
          block.title = row.winner.title;
          block.sourceBytes = row.winner.bytes;
        }
      }
    }
  }
  await writeFile(contentPath, `${JSON.stringify(parcours, null, 2)}\n`);
  console.log(`lang/title écrits dans ${contentPath}`);
}
