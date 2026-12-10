#!/usr/bin/env node
/**
 * Audit de qualité des quizz publiés, au-delà du validateur.
 *
 * Le validateur prouve qu'une réponse est vraie ; cet audit traque ce qui rend
 * une question inutile : preuve trop courte pour être vérifiable, énoncé creux,
 * question dupliquée entre deux blocs, résidu bibliographique, explication
 * paresseuse ou identique pour deux options.
 *
 * Usage : node scripts/audit-quiz-quality.mjs <slug> [--json]
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const slug = process.argv[2];
if (!slug) {
  console.error('usage : node scripts/audit-quiz-quality.mjs <slug>');
  process.exit(1);
}
const asJson = process.argv.includes('--json');

const dir = path.join('public', 'parcours', slug, 'quiz');
const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json'));

const BIBLIO = /(?<![\p{L}])(ISBN|ISSN|éditions?|Presses universitaires|collection|réédition|trad\.)(?![\p{L}])|\bpp?\.\s*\d/iu;
const CREUX = /^(Quelle est la date|Que s['’]est-il passé|À quelle date)/iu;
const TEMPORAL = /\b(En quelle ann[ée]e|Quelle ann[ée]e|À quelle date|À quand|Depuis quand|Jusqu'à quand|Quand|À partir de quand|Quelle p[ée]riode|Quel si[èe]cle)\b/iu;

const issues = [];
const seen = new Map();
let questions = 0;
let five = 0;

for (const file of files.sort()) {
  const block = file.replace(/\.json$/u, '');
  const quiz = JSON.parse(await readFile(path.join(dir, file), 'utf8'));
  if (quiz.questions.length === 5) five += 1;
  const temporal = quiz.questions.filter((q) => TEMPORAL.test(q.question)).length;
  if (temporal > 3) {
    issues.push({ where: block, type: 'trop de dates', detail: `${String(temporal)} questions temporelles` });
  }
  quiz.questions.forEach((q, index) => {
    questions += 1;
    const where = `${block} Q${String(index + 1)}`;
    if (q.evidence.length < 45) {
      issues.push({ where, type: 'preuve courte', detail: `${String(q.evidence.length)} caractères` });
    }
    if (BIBLIO.test(q.evidence)) {
      issues.push({ where, type: 'preuve bibliographique', detail: q.evidence.slice(0, 90) });
    }
    if (CREUX.test(q.question)) {
      issues.push({ where, type: 'énoncé creux', detail: q.question });
    }
    if (/\b(?:Aucun|Aucune) de ces réponses\b/iu.test(q.options.join(' '))) {
      issues.push({ where, type: 'option fourre-tout', detail: q.options.join(' | ') });
    }
    const keys = Object.keys(q.why ?? {});
    if (keys.length === 4) {
      const values = keys.map((key) => q.why[key]);
      if (new Set(values).size < 4) {
        issues.push({ where, type: 'explications identiques', detail: values.join(' | ') });
      }
    }
    const key = q.question.toLowerCase().replace(/\s+/gu, ' ').trim();
    if (seen.has(key)) {
      issues.push({ where, type: 'question dupliquée', detail: `déjà posée en ${seen.get(key)}` });
    } else {
      seen.set(key, where);
    }
  });
}

const byType = new Map();
for (const issue of issues) byType.set(issue.type, (byType.get(issue.type) ?? 0) + 1);

if (asJson) {
  console.log(JSON.stringify({ slug, blocks: files.length, questions, five, issues }, null, 2));
} else {
  console.log(`${slug} : ${String(files.length)} blocs, ${String(questions)} questions, ${String(five)} blocs à 5 questions`);
  if (issues.length === 0) {
    console.log('aucun défaut détecté');
  } else {
    for (const [type, count] of [...byType].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${type} : ${String(count)}`);
    }
    for (const issue of issues.slice(0, 30)) {
      console.log(`  - ${issue.where} · ${issue.type} · ${issue.detail}`);
    }
    if (issues.length > 30) console.log(`  … et ${String(issues.length - 30)} autres`);
  }
}
