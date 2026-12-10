#!/usr/bin/env node
/**
 * Rédaction assistée de la curation.
 *
 * Entrée  : content/parcours/france/curation-src/<bloc>.json — format compact
 *           { questions: [{ q, o:[4], a, e, kind, w:[4] }] } où `w` suit
 *           exactement l'ordre de `o` (aucune clé à recopier).
 * Sortie  : content/parcours/france/curation/<bloc>.json — format du validateur.
 *
 * Le script vérifie chaque preuve AVANT d'écrire et dit précisément ce qui
 * cloche : preuve absente de l'article, réponse non littérale, leurre présent
 * dans la preuve, bornes, options non distinctes. Rien n'est écrit si une
 * question échoue : on corrige d'abord.
 *
 * Usage : node scripts/curate.mjs <bloc> [<bloc>…]
 *         node scripts/curate.mjs --pending     (blocs sans curation)
 */
import { readFile, writeFile, mkdir, readdir, access } from 'node:fs/promises';
import path from 'node:path';

const slugArg = process.argv.indexOf('--parcours');
const SLUG = slugArg > 0 ? process.argv[slugArg + 1] : 'france';

const srcDir = path.join('content', 'parcours', SLUG, 'curation-src');
const outDir = path.join('content', 'parcours', SLUG, 'curation');
const cacheDir = path.join('.cache', 'parcours');

function norm(value) {
  return String(value)
    .normalize('NFC')
    .replace(/[’‘´]/gu, "'")
    .replace(/[“”«»]/gu, '"')
    .replace(/[–—−]/gu, '-')
    .replace(/\u00a0/gu, ' ')
    .replace(/[\u202f\u2009]/gu, ' ')
    .replace(/(\d)[\s](?=\d)/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

const exists = async (file) => access(file).then(() => true, () => false);
const FIX = process.argv.includes('--fix');

/** Variantes d'une réponse qui restent vraies mais deviennent littérales. */
function answerVariants(option) {
  const bare = option
    .replace(/^[「«“"]/, '')
    .replace(/[」»”"]$/, '')
    .trim();
  const noArticle = bare.replace(/^(?:l'|le |la |les |un |une |des |il |ils |elle |elles |on |à |au |aux |dans |en |de |du |d'|plus )/iu, '').trim();
  return [...new Set([bare, noArticle, noArticle.charAt(0).toUpperCase() + noArticle.slice(1)])]
    .filter((variant) => variant && variant !== option);
}

let ids = process.argv.slice(2).filter((arg, index, all) => {
  if (arg.startsWith('--')) return false;
  const previous = all[index - 1];
  return previous !== '--parcours';
});

if (ids[0] === '--pending') {
  const have = new Set(
    (await readdir(srcDir).catch(() => [])).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/u, '')),
  );
  const all = (await readdir(await exists(cacheDir) ? cacheDir : '.')).filter((f) => f.endsWith('.source.md'));
  ids = all.map((f) => f.replace(/\.source\.md$/u, '')).filter((id) => !have.has(id));
  console.log(ids.join(' '));
  process.exit(0);
}

await mkdir(outDir, { recursive: true });

let ok = 0;
let ko = 0;

for (const id of ids) {
  const srcPath = path.join(srcDir, `${id}.json`);
  if (!await exists(srcPath)) {
    console.log(`⚠ ${id} : source de curation absente (${srcPath})`);
    ko += 1;
    continue;
  }
  // Le texte français fait foi (article retenu puis traduit) ; à défaut, la
  // source d'origine, pour les parcours encore en français.
  const frPath = path.join(cacheDir, `${id}.fr.txt`);
  const originPath = path.join(cacheDir, `${id}.txt`);
  const articleRaw = await readFile(await exists(frPath) ? frPath : originPath, 'utf8');
  const article = norm(articleRaw);
  const expected = articleRaw.length < 3000 ? 5 : 10;
  const raw = JSON.parse(await readFile(srcPath, 'utf8'));
  const questions = Array.isArray(raw.questions) ? raw.questions : [];
  const problems = [];
  if (questions.length !== expected) problems.push(`${String(questions.length)} questions au lieu de ${String(expected)}`);

  const out = questions.map((item, index) => {
    const label = `Q${String(index + 1)}`;
    const o = (item.o ?? []).map((x) => String(x).trim());
    const a = Number(item.a);
    const e = String(item.e ?? '').trim();
    const w = (item.w ?? []).map((x) => String(x).trim());
    const q = String(item.q ?? '').trim();

    if (o.length !== 4) problems.push(`${label} : ${String(o.length)} options`);
    if (new Set(o.map(norm)).size !== o.length) problems.push(`${label} : options non distinctes`);
    if (!Number.isInteger(a) || a < 0 || a > 3) problems.push(`${label} : index de réponse invalide`);
    if (w.length !== o.length) problems.push(`${label} : ${String(w.length)} explications pour ${String(o.length)} options`);
    if (q.length < 8 || q.length > 150) problems.push(`${label} : énoncé ${String(q.length)} car.`);
    if (!q.endsWith('?')) problems.push(`${label} : énoncé sans « ? »`);
    if (e.length < 20 || e.length > 420) problems.push(`${label} : preuve ${String(e.length)} car.`);

    const eNorm = norm(e);
    if (!article.includes(eNorm)) {
      // Suggestion : la phrase de l'article qui ressemble le plus à la preuve
      // fournie, pour corriger une apostrophe ou un accord sans relire l'article.
      const words = new Set(eNorm.split(/[^a-z0-9à-ÿ']+/u).filter((w) => w.length > 3));
      let best = '';
      let bestScore = 0;
      for (const candidate of articleRaw.split(/(?<=[.!?])\s+/u)) {
        const c = norm(candidate);
        const score = c.split(/[^a-z0-9à-ÿ']+/u).filter((w) => words.has(w)).length;
        if (score > bestScore) { bestScore = score; best = candidate.trim(); }
      }
      problems.push(`${label} : preuve absente de l'article — proposé : ${JSON.stringify(best.slice(0, 400))}`);
    }
    if (Number.isInteger(a) && o[a]) {
      if (!eNorm.includes(norm(o[a]))) {
        const candidate = FIX
          ? answerVariants(o[a]).find((variant) => eNorm.includes(norm(variant))
            && o.every((other, i) => i === a || norm(other) !== norm(variant)))
          : undefined;
        if (candidate) {
          item.o[a] = candidate;
          o[a] = candidate;
          console.log(`  ~ ${id} ${label} : « ${candidate} »`);
        } else {
          problems.push(`${label} : réponse « ${o[a]} » non littérale dans la preuve`);
        }
      }
      o.forEach((option, i) => {
        if (i !== a && eNorm.includes(norm(option))) {
          problems.push(`${label} : leurre « ${option} » présent dans la preuve`);
        }
      });
    }
    return {
      question: q,
      options: o,
      answer: a,
      evidence: e,
      kind: String(item.kind ?? 'concept'),
      ...(item.f ? { f: String(item.f).trim() } : {}),
      ...(item.frole ? { frole: String(item.frole).trim() } : {}),
      why: Object.fromEntries(o.map((option, i) => [option, w[i] ?? ''])),
    };
  });

  if (problems.length > 0) {
    console.log(`✗ ${id}`);
    for (const problem of problems) console.log(`   ${problem}`);
    ko += 1;
    continue;
  }
  if (FIX) await writeFile(srcPath, `${JSON.stringify(raw, null, 2)}\n`);
  await writeFile(path.join(outDir, `${id}.json`), `${JSON.stringify({ questions: out }, null, 2)}\n`);
  console.log(`✓ ${id}`);
  ok += 1;
}

console.log(`\n${String(ok)} prêts · ${String(ko)} à corriger`);
if (ko > 0) process.exitCode = 1;
