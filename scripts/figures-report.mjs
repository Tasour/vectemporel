#!/usr/bin/env node
/**
 * Couverture des figures emblématiques, parcours par parcours.
 *
 * Objectif produit : 3 figures par bloc, 5 au maximum, 1 seulement quand
 * l'article ne contient aucun individu central. Ce rapport mesure l'écart réel,
 * bloc par bloc, et liste ce qui reste à écrire.
 *
 * Usage : node scripts/figures-report.mjs [slug...]
 */
import { readFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';

const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const slugs = wanted.length
  ? wanted
  : (await readdir(path.join('content', 'parcours')))
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace(/\.json$/u, ''));

const exists = (file) => access(file).then(() => true, () => false);

for (const slug of slugs) {
  const quizDir = path.join('public', 'parcours', slug, 'quiz');
  const parcours = JSON.parse(await readFile(path.join('content', 'parcours', `${slug}.json`), 'utf8'));
  const blocks = parcours.modules.flatMap((m) => m.chapters.flatMap((c) => c.axes.flatMap((a) => a.blocks)));

  const rows = [];
  for (const block of blocks) {
    const file = path.join(quizDir, `${block.id}.json`);
    if (!await exists(file)) {
      rows.push({ id: block.id, title: block.title, count: null });
      continue;
    }
    const quiz = JSON.parse(await readFile(file, 'utf8'));
    const names = new Set(quiz.questions.filter((q) => q.figure).map((q) => q.figure.name));
    rows.push({ id: block.id, title: block.title, count: names.size, names: [...names] });
  }

  const scored = rows.filter((row) => row.count !== null);
  const average = scored.length
    ? (scored.reduce((sum, row) => sum + row.count, 0) / scored.length).toFixed(2)
    : '0';
  const three = scored.filter((row) => row.count >= 3).length;
  const two = scored.filter((row) => row.count === 2).length;
  const one = scored.filter((row) => row.count === 1).length;
  const zero = scored.filter((row) => row.count === 0).length;
  const missing = rows.filter((row) => row.count === null).length;

  console.log(`\n== ${slug} — ${String(scored.length)} quizz, moyenne ${average} figure(s)`);
  console.log(`   3+ : ${String(three)} · 2 : ${String(two)} · 1 : ${String(one)} · 0 : ${String(zero)} · sans quizz : ${String(missing)}`);
  const weak = scored.filter((row) => row.count < 3);
  if (weak.length) {
    console.log(`   à compléter : ${weak.map((row) => `${row.id}(${String(row.count)})`).join(' ')}`);
  }
  const empty = rows.filter((row) => row.count === null);
  if (empty.length) {
    console.log(`   sans quizz : ${empty.map((row) => row.id).join(' ')}`);
  }
}
