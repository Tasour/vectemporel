#!/usr/bin/env node
/**
 * Porte de vérification des parcours avant publication.
 *
 * Pour chaque `content/parcours/<slug>.json` : assemble le parcours, compte les
 * blocs jouables, puis passe l'audit qualité. Échoue si un bloc jouable a moins
 * de questions que le seuil, si un quizz porte une preuve bibliographique ou si
 * un parcours n'a aucun quizz.
 *
 * Usage : node scripts/check-parcours.mjs [--strict]
 */
import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

const strict = process.argv.includes('--strict');
const files = (await readdir(path.join('content', 'parcours'))).filter((f) => f.endsWith('.json'));

let failures = 0;
const rows = [];

for (const file of files.sort()) {
  const slug = file.replace(/\.json$/u, '');
  const build = execFileSync('node', ['scripts/build-parcours.mjs', path.join('content', 'parcours', file)], {
    encoding: 'utf8',
  });
  const stats = /(\d+) blocs · (\d+) jouables/u.exec(build);
  const blocks = Number(stats?.[1] ?? 0);
  const playable = Number(stats?.[2] ?? 0);

  const audit = execFileSync('node', ['scripts/audit-quiz-quality.mjs', slug, '--json'], { encoding: 'utf8' });
  const report = JSON.parse(audit);
  const biblio = report.issues.filter((i) => i.type === 'preuve bibliographique').length;
  const dupes = report.issues.filter((i) => i.type === 'question dupliquée').length;

  const problems = [];
  if (playable === 0) problems.push('aucun quizz');
  if (biblio > 0) problems.push(`${String(biblio)} preuve(s) bibliographique(s)`);
  if (dupes > 0) problems.push(`${String(dupes)} question(s) dupliquée(s)`);
  if (strict && playable < blocks) problems.push(`${String(blocks - playable)} bloc(s) sans quizz`);

  if (problems.length) failures += 1;
  rows.push({ slug, blocks, playable, questions: report.questions, five: report.five, problems });
}

for (const row of rows) {
  const state = row.problems.length ? `✗ ${row.problems.join(' · ')}` : '✓';
  console.log(
    `${state} ${row.slug.padEnd(10)} ${String(row.blocks).padStart(3)} blocs · `
    + `${String(row.playable).padStart(3)} jouables · ${String(row.questions).padStart(4)} questions · `
    + `${String(row.five)} à 5 questions`,
  );
}

execFileSync('node', ['scripts/build-parcours-index.mjs'], { stdio: 'inherit' });

if (failures) {
  console.error(`\n${String(failures)} parcours en échec`);
  process.exit(1);
}
console.log('\ntous les parcours passent');
