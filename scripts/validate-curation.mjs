#!/usr/bin/env node
/**
 * Valide la curation des quizz et publie les fichiers v3.
 *
 * Entrée  : content/parcours/france/curation/<block>.json
 * Sortie  : public/parcours/france/quiz/<block>.json (version 3)
 *
 * Une question n'est acceptée que si :
 *   - l'énoncé est court et se termine par « ? » ;
 *   - quatre options distinctes, non vides ;
 *   - la bonne réponse apparaît dans la phrase-preuve ;
 *   - aucun leurre n'apparaît dans cette phrase ;
 *   - la phrase-preuve est littéralement présente dans l'article ;
 *   - la preuve ne vient pas d'une section de bibliographie ;
 *   - aucune trace de wikitext ne subsiste ;
 *   - chaque option possède une explication (`why`).
 *
 * Un bloc n'est publié que si ses dix questions passent. Sinon il est signalé
 * dans docs/quiz-curation-report.md et l'ancien quizz reste en place.
 *
 * Usage :
 *   node scripts/validate-curation.mjs [content/parcours/france.json] [--only id,id]
 */
import { readFile, writeFile, mkdir, readdir, access } from 'node:fs/promises';
import path from 'node:path';

const contentPath = process.argv[2]?.endsWith('.json') ? process.argv[2] : 'content/parcours/france.json';
const slug = path.basename(contentPath, '.json');
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > 0 ? new Set(process.argv[onlyArg + 1].split(',')) : null;

const root = process.cwd();
const cacheDir = path.join(root, '.cache', 'parcours');
const curationDir = path.join(root, 'content', 'parcours', slug, 'curation');
const quizDir = path.join(root, 'public', 'parcours', slug, 'quiz');
const reportPath = path.join(root, 'docs', slug === 'france' ? 'quiz-curation-report.md' : `quiz-curation-report-${slug}.md`);

const KINDS = new Set(['date', 'person', 'place', 'concept', 'process', 'number', 'event']);
/** Plafond de questions portant sur une date ou une période. */
const MAX_TEMPORAL = 3;
/** Chaque bloc met en avant une figure ; viser trois, jamais plus de cinq. */
const MIN_FIGURES = 1;
const MAX_FIGURES = 5;
const TEMPORAL = /\b(En quelle ann[ée]e|Quelle ann[ée]e|À quelle date|À quand|Depuis quand|Jusqu'à quand|Quand|À partir de quand|Quelle p[ée]riode|Quel si[èe]cle)\b/iu;
const RESIDUE = /\[\[|\]\]|\{\{|\}\}|<ref|modifier|={2,}/iu;
// Bornes de mot explicites : « \b » ne suffit pas avec les accents, et
// laissait passer « expédition » (édition) ou « synthèse » (thèse).
const BIBLIO = /(?<![a-zà-ÿ])(?:ISBN|Presses?|Éditions?|Errance|Payot|Gallimard|Seuil|Flammarion|Perrin|Belin|Hachette|Armand Colin|PUF|CNRS Éditions|Ouest-France|lire en ligne|périodiques?|revues?|thèses?|mémoire de maîtrise)(?![a-zà-ÿ])/iu;
const PUBLICATION = /(ouvrage|édition|paru(?:e)? en|article de revue|périodique|thèse|rapport de recherche|ISBN)/iu;

const exists = async (file) => {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
};

/** Normalisation robuste : casse, espaces, apostrophes et tirets typographiques. */
function norm(value) {
  return String(value)
    .normalize('NFC')
    .replace(/[’‘´]/gu, "'")
    .replace(/[“”«»]/gu, '"')
    .replace(/[–—−]/gu, '-')
    .replace(/\u00a0/gu, ' ')
    .replace(/[\u202f\u2009]/gu, ' ')
    // « 42 000 » et « 42000 » désignent le même nombre.
    .replace(/(\d)[\s](?=\d)/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

function hasDigit(value) {
  return /\d/u.test(value);
}

function isYear(value) {
  return /^\s*(?:vers\s+)?-?\d{1,7}(?:\s*(?:av\.?\s*J\.?-?C\.?|apr\.?\s*J\.?-?C\.?))?\s*$/iu.test(value);
}

/** Sections dont les phrases ne peuvent pas servir de preuve. */
function excludedSentences(txt) {
  // Le .txt ne conserve pas les titres : on repère les marqueurs de bas de page
  // les plus fréquents et on écarte les phrases qui y ressemblent.
  return new Set(
    txt
      .split(/(?<=[.!?])\s+/u)
      .map(norm)
      .filter((sentence) => BIBLIO.test(sentence) || /\b\d{4}\s*[,;]\s*(?:p\.|pp\.|\d)/iu.test(sentence)),
  );
}

function validateQuestion(question, articleNorm, excluded, index) {
  const problems = [];
  const label = `Q${String(index + 1)}`;

  if (typeof question !== 'object' || question === null) return [`${label} : objet attendu`];
  const text = typeof question.question === 'string' ? question.question.trim() : '';
  const options = Array.isArray(question.options) ? question.options.map((o) => String(o).trim()) : [];
  const evidence = typeof question.evidence === 'string' ? question.evidence.trim() : '';
  const answer = Number(question.answer);
  const kind = String(question.kind ?? 'concept');
  const why = question.why && typeof question.why === 'object' && !Array.isArray(question.why) ? question.why : null;

  if (text.length < 8 || text.length > 150) problems.push(`${label} : énoncé hors bornes (${String(text.length)} car.)`);
  if (!text.endsWith('?')) problems.push(`${label} : énoncé sans « ? »`);
  if (options.length !== 4) problems.push(`${label} : ${String(options.length)} options au lieu de 4`);
  if (options.some((option) => option.length < 1 || option.length > 80)) problems.push(`${label} : option vide ou > 80 car.`);
  if (new Set(options.map(norm)).size !== 4) problems.push(`${label} : options non distinctes`);
  if (!Number.isInteger(answer) || answer < 0 || answer > 3) problems.push(`${label} : réponse invalide`);
  if (evidence.length < 20 || evidence.length > 420) problems.push(`${label} : preuve hors bornes (${String(evidence.length)} car.)`);
  if (!KINDS.has(kind)) problems.push(`${label} : type inconnu « ${kind} »`);
  if (RESIDUE.test(text) || options.some((option) => RESIDUE.test(option)) || RESIDUE.test(evidence)) {
    problems.push(`${label} : résidu de wikitext`);
  }
  if (BIBLIO.test(evidence) || excluded.has(norm(evidence))) problems.push(`${label} : preuve bibliographique`);
  if (kind === 'date' && PUBLICATION.test(evidence)) problems.push(`${label} : date de publication, pas un fait historique`);

  const evidenceNorm = norm(evidence);
  const figure = question.f ? String(question.f).trim() : null;
  if (!articleNorm.includes(evidenceNorm)) problems.push(`${label} : preuve absente de l'article`);
  if (answer >= 0 && answer <= 3) {
    const good = options[answer];
    if (!good) problems.push(`${label} : bonne réponse introuvable`);
    else if (!evidenceNorm.includes(norm(good))) problems.push(`${label} : la réponse n'est pas dans la preuve`);
    options.forEach((option, optionIndex) => {
      if (optionIndex !== answer && evidenceNorm.includes(norm(option))) {
        problems.push(`${label} : le leurre « ${option} » figure dans la preuve`);
      }
    });
  }
  if (kind === 'date') {
    const yearCount = options.filter(isYear).length;
    if (yearCount < 3) problems.push(`${label} : options de date non homogènes`);
  } else if (kind !== 'number' && options.filter(isYear).length >= 3) {
    // Un décompte (« 4000 ouvriers ») n'est pas une date : le type number
    // dispense du contrôle d'homogénéité temporelle.
    problems.push(`${label} : options de date pour un fait non daté`);
  }
  if (figure) {
    if (String(figure).trim().length < 3) problems.push(`${label} : figure vide`);
    else if (!evidenceNorm.includes(norm(figure))) {
      problems.push(`${label} : la figure « ${String(figure)} » n'est pas dans la preuve`);
    }
  }
  if (!why) {
    problems.push(`${label} : explications « why » manquantes`);
  } else {
    for (const option of options) {
      const match = Object.entries(why).find(([key]) => norm(key) === norm(option));
      if (!match) problems.push(`${label} : aucune explication pour « ${option} »`);
      else if (String(match[1]).trim().length < 3 || String(match[1]).trim().length > 180) {
        problems.push(`${label} : explication hors bornes pour « ${option} »`);
      }
    }
  }
  return problems;
}

function validateBlock(id, curation, articleTxt, figureException = '') {
  const problems = [];
  if (!curation || typeof curation !== 'object') return { ok: false, problems: ['JSON invalide'], questions: [] };
  const questions = Array.isArray(curation.questions) ? curation.questions : [];
  // Un article très court ne porte pas dix faits mémorables : cinq valent mieux
  // que dix questions inventées pour remplir. Le seuil de réussite suit (4/5).
  const expected = articleTxt.length < 3000 ? 5 : 10;
  if (questions.length !== expected) problems.push(`${String(expected)} questions attendues, ${String(questions.length)} trouvées`);
  const articleNorm = norm(articleTxt);
  const excluded = excludedSentences(articleTxt);
  const seen = new Set();
  questions.forEach((question, index) => {
    const found = validateQuestion(question, articleNorm, excluded, index);
    problems.push(...found);
    const key = norm(question?.question ?? '');
    if (key && seen.has(key)) problems.push(`Q${String(index + 1)} : énoncé dupliqué`);
    if (key) seen.add(key);
  });
  // Une question doit varier : la chronologie est facile à prouver, donc elle
  // envahit vite un quizz. Trois questions temporelles au maximum par bloc ; le
  // reste porte sur les acteurs, les lieux, les causes et les notions.
  const figures = questions.filter((question) => question?.f).length;
  if (figures < MIN_FIGURES && !figureException) {
    problems.push(`aucune figure emblématique (minimum ${String(MIN_FIGURES)})`);
  } else if (figures > MAX_FIGURES) {
    problems.push(`${String(figures)} figures (maximum ${String(MAX_FIGURES)})`);
  }
  const temporal = questions.filter((question) => TEMPORAL.test(String(question?.question ?? ''))).length;
  if (temporal > MAX_TEMPORAL) {
    problems.push(`${String(temporal)} questions temporelles (maximum ${String(MAX_TEMPORAL)})`);
  }
  const valid = problems.length === 0;
  return {
    ok: valid,
    problems,
    questions: valid
      ? questions.map((question) => ({
        question: question.question.trim(),
        options: question.options.map((option) => String(option).trim()),
        answer: Number(question.answer),
        evidence: question.evidence.trim(),
        kind: String(question.kind ?? 'concept'),
        ...(question.f ? { figure: { name: String(question.f).trim(), role: String(question.frole ?? '').trim() } } : {}),
        why: Object.fromEntries(
          question.options.map((option) => {
            const text = String(option).trim();
            const match = Object.entries(question.why)
              .find(([key]) => norm(key) === norm(text));
            return [text, String(match?.[1] ?? '').trim()];
          }),
        ),
      }))
      : [],
  };
}

const parcours = JSON.parse(await readFile(contentPath, 'utf8'));
const blocks = parcours.modules.flatMap((module) => module
  .chapters.flatMap((chapter) => chapter.axes.flatMap((axis) => axis.blocks)));
const todo = blocks.filter((block) => !only || only.has(block.id));

await mkdir(quizDir, { recursive: true });
await mkdir(path.dirname(reportPath), { recursive: true });

const rows = [];
let published = 0;
for (const block of todo) {
  const curationPath = path.join(curationDir, `${block.id}.json`);
  if (!await exists(curationPath)) {
    rows.push({ id: block.id, status: 'absente', problems: ['curation absente'] });
    continue;
  }
  const txtPath = await exists(path.join(cacheDir, `${block.id}.fr.txt`))
    ? path.join(cacheDir, `${block.id}.fr.txt`)
    : path.join(cacheDir, `${block.id}.txt`);
  if (!await exists(txtPath)) {
    rows.push({ id: block.id, status: 'échec', problems: ['source .txt absente (relancer fetch-quiz-sources)'] });
    continue;
  }
  let curation;
  try {
    curation = JSON.parse(await readFile(curationPath, 'utf8'));
  } catch (error) {
    rows.push({ id: block.id, status: 'échec', problems: [`JSON invalide : ${error instanceof Error ? error.message : String(error)}`] });
    continue;
  }
  const articleTxt = await readFile(txtPath, 'utf8');
  const result = validateBlock(block.id, curation, articleTxt, String(block.figureException ?? ''));
  if (!result.ok) {
    rows.push({ id: block.id, status: 'échec', problems: result.problems });
    continue;
  }
  await writeFile(
    path.join(quizDir, `${block.id}.json`),
    `${JSON.stringify({ version: 3, questions: result.questions }, null, 0)}\n`,
  );
  rows.push({ id: block.id, status: 'publié', problems: [] });
  published += 1;
}

const failed = rows.filter((row) => row.status === 'échec');
const missing = rows.filter((row) => row.status === 'absente');
const report = [
  '# Rapport de curation des quizz',
  '',
  `- blocs traités : ${String(rows.length)}`,
  `- publiés : ${String(published)}`,
  `- échecs : ${String(failed.length)}`,
  `- absents : ${String(missing.length)}`,
  '',
  '## Échecs',
  '',
  ...(failed.length === 0 ? ['Aucun.'] : failed.flatMap((row) => [`### ${row.id}`, '', ...row.problems.map((problem) => `- ${problem}`), ''])),
  '## Absents',
  '',
  ...(missing.length === 0 ? ['Aucun.'] : missing.map((row) => `- ${row.id}`)),
  '',
].join('\n');
await writeFile(reportPath, report);

console.log(`${String(published)} quizz publiés · ${String(failed.length)} échecs · ${String(missing.length)} absents`);
for (const row of failed.slice(0, 20)) {
  console.log(`  ✗ ${row.id} : ${row.problems.slice(0, 3).join(' | ')}`);
}
