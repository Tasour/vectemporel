#!/usr/bin/env node
/**
 * Reformule les énoncés des quizz déjà générés, sans retélécharger d'article.
 *
 * Les faits ne changent pas : seules les tournures sont réécrites pour être
 * lisibles. Utile quand la formulation du générateur évolue.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const dir = process.argv[2] ?? 'public/parcours/france/quiz';
const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
let changed = 0;

for (const file of files) {
  const full = path.join(dir, file);
  const quiz = JSON.parse(await readFile(full, 'utf8'));
  let touched = false;
  for (const question of quiz.questions) {
    const before = question.question;
    question.question = before
      .replace(/^Quel nom cette phrase décrit-elle : « (.*) » \?$/u, 'Quel nom complète cette phrase ? « $1 »')
      .replace(/^En quelle année : « (.*) » \?$/u, 'Quelle année complète cette phrase ? « $1 »');
    if (question.question !== before) touched = true;
  }
  if (touched) {
    await writeFile(full, JSON.stringify(quiz));
    changed += 1;
  }
}

console.log(`${String(changed)} quizz reformulés sur ${String(files.length)}`);
