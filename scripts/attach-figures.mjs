#!/usr/bin/env node
/**
 * Rattache à chaque bloc sa figure emblématique.
 *
 * Chaque cours doit incarner sa période : au moins une question porte sur une
 * personne nommée, centrale dans l'article. Ce script repère, dans les quizz
 * déjà écrits, la meilleure question « personne » vérifiable — réponse présente
 * dans la phrase-preuve et personne réelle confirmée par ses catégories
 * Wikipédia — puis l'annote (`f`, `frole`). Les blocs sans candidat sont
 * listés : c'est là qu'il faut écrire une question à la main.
 *
 * Usage :
 *   node scripts/attach-figures.mjs france            # rapport
 *   node scripts/attach-figures.mjs france --apply    # écrit f/frole
 */
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';

const slug = process.argv[2];
if (!slug) {
  console.error('usage : node scripts/attach-figures.mjs <slug> [--apply]');
  process.exit(1);
}
const apply = process.argv.includes('--apply');
const UA = 'Vectemporel-parcours/1.0 (https://github.com/Tasour/vectemporel)';
const cacheDir = path.join('.cache', 'figures');

const exists = (file) => access(file).then(() => true, () => false);

/** Une personne a une catégorie de naissance sur Wikipédia. */
async function isPerson(name) {
  const clean = name.replace(/^(l'|la |le |les |un |une |des )/iu, '').trim();
  if (!/^[A-ZÀ-Ý]/u.test(clean) || clean.split(/\s+/u).length > 5) return false;
  const file = path.join(cacheDir, `${clean.replace(/[^\p{L}\p{N}]+/gu, '_')}.json`);
  if (await exists(file)) return JSON.parse(await readFile(file, 'utf8')).person;
  const url = new URL('https://fr.wikipedia.org/w/api.php');
  url.searchParams.set('action', 'query');
  url.searchParams.set('format', 'json');
  url.searchParams.set('prop', 'categories');
  url.searchParams.set('cllimit', '80');
  url.searchParams.set('redirects', '1');
  url.searchParams.set('titles', clean);
  let person = false;
  try {
    const response = await fetch(url, { headers: { 'user-agent': UA } });
    if (response.ok) {
      const data = await response.json();
      const page = Object.values(data?.query?.pages ?? {})[0];
      const categories = (page?.categories ?? []).map((c) => c.title);
      person = page?.missing === undefined
        && categories.some((title) => /Catégorie:Naissance (en|au|vers|dans|à)/u.test(title));
    }
  } catch { person = false; }
  await mkdir(cacheDir, { recursive: true });
  await writeFile(file, JSON.stringify({ name: clean, person }));
  return person;
}

const norm = (value) => String(value)
  .normalize('NFC')
  .replace(/[’‘´]/gu, "'")
  .replace(/[–—−]/gu, '-')
  .replace(/\u00a0/gu, ' ')
  .replace(/\s+/gu, ' ')
  .trim()
  .toLowerCase();

const parcours = JSON.parse(await readFile(path.join('content', 'parcours', `${slug}.json`), 'utf8'));
const blocks = parcours.modules.flatMap((m) => m.chapters.flatMap((c) => c.axes.flatMap((a) => a.blocks)));

/** Les deux formats coexistent : curation-src (compact) et curation (publié). */
async function loadBlock(id) {
  const compact = path.join('content', 'parcours', slug, 'curation-src', `${id}.json`);
  const published = path.join('content', 'parcours', slug, 'curation', `${id}.json`);
  if (await exists(compact)) {
    const data = JSON.parse(await readFile(compact, 'utf8'));
    return { file: compact, questions: data.questions, kind: 'compact', data };
  }
  if (await exists(published)) {
    const data = JSON.parse(await readFile(published, 'utf8'));
    return { file: published, questions: data.questions, kind: 'published', data };
  }
  return null;
}

const rows = [];
let annotated = 0;
for (const block of blocks) {
  const loaded = await loadBlock(block.id);
  if (!loaded) { rows.push({ id: block.id, status: 'sans curation' }); continue; }
  if (loaded.questions.some((q) => q.f)) { rows.push({ id: block.id, status: 'déjà' }); continue; }

  let chosen = null;
  for (const question of loaded.questions) {
    const options = question.options ?? question.o ?? [];
    const answer = Number(question.answer ?? question.a);
    const good = String(options[answer] ?? '').trim();
    const evidence = norm(question.evidence ?? question.e ?? '');
    if (!good || !evidence.includes(norm(good))) continue;
    if (!await isPerson(good)) continue;
    chosen = { question, good };
    break;
  }

  if (!chosen) { rows.push({ id: block.id, status: 'aucune figure' }); continue; }
  rows.push({ id: block.id, status: 'figure', name: chosen.good });

  if (apply) {
    const target = chosen.question;
    if (loaded.kind === 'compact') {
      target.f = chosen.good;
    } else {
      target.f = chosen.good;
      target.frole = '';
    }
    await writeFile(loaded.file, `${JSON.stringify(loaded.data, null, 2)}\n`);
    annotated += 1;
  }
}

for (const row of rows) {
  const label = row.status === 'figure' ? `figure : ${row.name}` : row.status;
  console.log(`  ${row.id.padEnd(34)} ${label}`);
}
const missing = rows.filter((r) => r.status === 'aucune figure').length;
console.log(`\n${String(rows.length)} blocs · ${String(rows.filter((r) => r.status === 'figure').length)} avec figure · ${String(missing)} à écrire${apply ? ` · ${String(annotated)} annotés` : ''}`);
