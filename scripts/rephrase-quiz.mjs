/**
 * Varie les tournures des questions déjà générées.
 *
 * Dix questions qui commencent toutes par « Quelle année complète cette
 * phrase ? » donnent l'impression d'un formulaire. Les questions sont
 * réécrites par rotation, sans toucher aux options, à la réponse ni à la
 * phrase-preuve : le contenu reste identique, seule la formulation change.
 *
 *   node scripts/rephrase-quiz.mjs [dossier]
 */
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] ?? 'public/parcours/france/quiz';

const DATE = [
  (excerpt) => `Quelle année complète cette phrase ? « ${excerpt} »`,
  (excerpt) => `En quelle année cela se passe-t-il ? « ${excerpt} »`,
  (excerpt) => `À quelle date se rapporte ce passage ? « ${excerpt} »`,
  (excerpt) => `Quand cet événement a-t-il eu lieu ? « ${excerpt} »`,
];

const NAME = [
  (excerpt) => `Quel nom complète cette phrase ? « ${excerpt} »`,
  (excerpt) => `Qui ou quoi désigne ce passage ? « ${excerpt} »`,
  (excerpt) => `Quel acteur complète ce récit ? « ${excerpt} »`,
];

const PLACE = [
  (title) => `Où se déroule « ${title} » ?`,
  (title) => `Sur quel lieu porte « ${title} » ?`,
  (title) => `Quel lieu est le théâtre de « ${title} » ?`,
];

/** Extrait le sujet entre guillemets, quel que soit l'habillage. */
function quoted(text) {
  const match = /«\s*(.+?)\s*»/u.exec(text);
  return match?.[1] ?? null;
}

function rephrase(question, index) {
  const subject = quoted(question);
  if (!subject) return question;
  if (/complète cette phrase|En quelle année|À quelle date|Quand cet événement/u.test(question)) {
    const year = /année complète cette phrase \? «/u.test(question);
    const list = year ? DATE : DATE;
    return (list[index % list.length] ?? list[0])(subject);
  }
  if (/Quel nom complète|Qui ou quoi désigne|Quel acteur complète/u.test(question)) {
    return (NAME[index % NAME.length] ?? NAME[0])(subject);
  }
  if (/Où se déroule|Sur quel lieu porte|Quel lieu est le théâtre/u.test(question)) {
    return (PLACE[index % PLACE.length] ?? PLACE[0])(subject);
  }
  return question;
}

if (!fs.existsSync(dir)) {
  console.error(`dossier absent : ${dir}`);
  process.exit(1);
}

let files = 0;
let changed = 0;
for (const entry of fs.readdirSync(dir)) {
  if (!entry.endsWith('.json')) continue;
  const file = path.join(dir, entry);
  const quiz = JSON.parse(fs.readFileSync(file, 'utf8'));
  let touched = 0;
  quiz.questions = (quiz.questions ?? []).map((question, index) => {
    const next = rephrase(question.question, index);
    if (next !== question.question) touched += 1;
    return { ...question, question: next };
  });
  if (touched > 0) {
    fs.writeFileSync(file, `${JSON.stringify(quiz)}\n`);
    changed += 1;
  }
  files += 1;
}

console.log(`${String(changed)} quizz reformulés sur ${String(files)}`);
