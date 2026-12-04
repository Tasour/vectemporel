#!/usr/bin/env node
/**
 * Assemble un parcours publié : structure, quizz, compteurs.
 *
 * Le fichier de contenu reste la source de vérité ; les quizz générés vivent
 * à côté (`public/parcours/<slug>/quiz/`). Ce script les fusionne et écrit
 * `public/parcours/<slug>/index.json`, que l'application charge.
 *
 * Il refuse d'écrire si la structure est incohérente (identifiants dupliqués,
 * quizz mal formé) : publier un parcours cassé serait pire que ne rien publier.
 *
 * Usage : node scripts/build-parcours.mjs content/parcours/france.json
 */
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

const [, , contentPath] = process.argv;
if (!contentPath) {
  console.error('usage : node scripts/build-parcours.mjs content/parcours/<slug>.json');
  process.exit(1);
}

const parcours = JSON.parse(await readFile(contentPath, 'utf8'));
const quizDir = path.join('public', 'parcours', parcours.slug, 'quiz');

let quizFiles = [];
try {
  quizFiles = (await readdir(quizDir)).filter((f) => f.endsWith('.json'));
} catch {
  // pas de quizz : le parcours reste publiable, avec des blocs non jouables
}

const quizzes = new Map();
for (const file of quizFiles) {
  const raw = JSON.parse(await readFile(path.join(quizDir, file), 'utf8'));
  quizzes.set(file.replace(/\.json$/u, ''), raw);
}

const problems = [];
const ids = new Set();
const blockIds = new Set();
let blocks = 0;
let playable = 0;
let minutes = 0;
const withoutQuiz = [];

function validQuiz(quiz) {
  // Cinq questions suffisent pour un bloc court (seuil 4/5).
  if (!quiz || !Array.isArray(quiz.questions) || quiz.questions.length < 5) return false;
  return quiz.questions.every((q) => (
    typeof q.question === 'string'
    && Array.isArray(q.options)
    && q.options.length === 4
    && new Set(q.options.map((o) => String(o).toLowerCase())).size === 4
    && Number.isInteger(q.answer) && q.answer >= 0 && q.answer <= 3
    && typeof q.evidence === 'string' && q.evidence.length > 0
  ));
}

for (const module of parcours.modules) {
  if (ids.has(module.id)) problems.push(`module dupliqué : ${module.id}`);
  ids.add(module.id);
  for (const chapter of module.chapters) {
    if (ids.has(chapter.id)) problems.push(`chapitre dupliqué : ${chapter.id}`);
    ids.add(chapter.id);
    for (const axis of chapter.axes) {
      if (ids.has(axis.id)) problems.push(`axe dupliqué : ${axis.id}`);
      ids.add(axis.id);
      for (const block of axis.blocks) {
        // Un identifiant de bloc peut coïncider avec un identifiant d'axe ou de
        // module (« Gaule romaine » donne « gaule-romaine »). On le préfixe par
        // son axe : stable, unique, et le fichier de quizz reste indexé sur
        // l'identifiant d'origine.
        const original = block.id;
        const scoped = `${axis.id}--${original}`;
        if (blockIds.has(scoped)) problems.push(`bloc dupliqué : ${scoped}`);
        blockIds.add(scoped);
        blocks += 1;
        minutes += Number(block.minutes ?? 0);
        // Le quizz n'est pas embarqué dans le manifeste : il est servi à part
        // et chargé à l'ouverture du bloc. Le manifeste reste léger.
        const quiz = quizzes.get(original);
        if (validQuiz(quiz)) {
          delete block.quiz;
          block.hasQuiz = true;
          block.quizFile = `${original}.json`;
          block.quizLength = quiz.questions.length;
          block.quizLength = quiz.questions.length;
          playable += 1;
        } else {
          delete block.quiz;
          delete block.hasQuiz;
          delete block.quizFile;
          delete block.quizLength;
          withoutQuiz.push(scoped);
        }
        block.id = scoped;
      }
    }
  }
}

if (problems.length > 0) {
  console.error('parcours incohérent :');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

const out = {
  ...parcours,
  stats: {
    modules: parcours.modules.length,
    chapters: parcours.modules.reduce((s, m) => s + m.chapters.length, 0),
    axes: parcours.modules.reduce((s, m) => s + m.chapters.reduce((a, c) => a + c.axes.length, 0), 0),
    blocks,
    playable,
    minutes,
    withoutQuiz,
  },
};

const outPath = path.join('public', 'parcours', parcours.slug, 'index.json');
await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(out));

console.log(`${parcours.slug} : ${String(out.stats.modules)} modules · ${String(out.stats.chapters)} chapitres · ${String(out.stats.axes)} axes`);
console.log(`${String(blocks)} blocs · ${String(playable)} jouables · ${String(withoutQuiz.length)} sans quizz · ${String(Math.round(minutes / 60))} h de lecture`);
if (withoutQuiz.length > 0) console.log(`sans quizz : ${withoutQuiz.slice(0, 8).join(', ')}${withoutQuiz.length > 8 ? '…' : ''}`);
