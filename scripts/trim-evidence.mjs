#!/usr/bin/env node
/**
 * Choisit une preuve littérale qui départage vraiment.
 *
 * Une preuve trop courte ne prouve rien ; une preuve trop large fait entrer les
 * leurres. On cherche donc, dans l'article, **la phrase exacte** qui contient la
 * bonne réponse et aucun leurre, et à défaut la phrase augmentée de la
 * suivante. Tout est recopié du texte source : rien n'est inventé.
 *
 * Usage : node scripts/trim-evidence.mjs [slug...] [--dry]
 */
import { readFile, writeFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const slugs = args.filter((arg) => !arg.startsWith('-'));
const targets = slugs.length ? slugs : ['france', 'cambodge', 'laos', 'vietnam', 'thailande'];

const exists = (file) => access(file).then(() => true, () => false);
const norm = (value) => String(value)
  .normalize('NFC')
  .replace(/[’‘´]/gu, "'")
  .replace(/[–—−]/gu, '-')
  .replace(/\u00a0/gu, ' ')
  .replace(/\s+/gu, ' ')
  .trim()
  .toLowerCase();

function sentencesOf(text) {
  return text
    .replace(/\s+/gu, ' ')
    .split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý«"])/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 20);
}

/** Phrase littérale contenant la réponse et aucun leurre. */
function plainSentence(sentences, answer, distractors) {
  const a = norm(answer);
  const bad = distractors.map(norm).filter((option) => option.length > 2);
  for (const sentence of sentences) {
    const value = norm(sentence);
    if (!value.includes(a)) continue;
    if (sentence.length < 45) continue;
    if (bad.some((option) => value.includes(option))) continue;
    if (sentence.length > 420) continue;
    return sentence;
  }
  // Deux phrases consécutives, si cela suffit et reste sans leurre.
  for (let index = 0; index < sentences.length - 1; index += 1) {
    const pair = `${sentences[index] ?? ''} ${sentences[index + 1] ?? ''}`.trim();
    const value = norm(pair);
    if (!value.includes(a)) continue;
    if (bad.some((option) => value.includes(option))) continue;
    if (pair.length < 45 || pair.length > 420) continue;
    return pair;
  }
  return null;
}

for (const slug of targets) {
  const curationDir = path.join('content', 'parcours', slug, 'curation-src');
  if (!await exists(curationDir)) continue;
  let fixed = 0;
  let stuck = 0;
  const stuckList = [];

  for (const file of (await readdir(curationDir)).filter((name) => name.endsWith('.json'))) {
    const id = file.replace(/\.json$/u, '');
    const cachePath = path.join('.cache', 'parcours', `${id}.txt`);
    if (!await exists(cachePath)) continue;
    const filePath = path.join(curationDir, file);
    const data = JSON.parse(await readFile(filePath, 'utf8'));
    const raw = await readFile(cachePath, 'utf8');
    const articleNorm = norm(raw);
    // Une phrase n'est retenue que si elle existe littéralement dans l'article
    // et ressemble à de la prose, pas à une ligne d'infobox.
    const prose = (sentence) => {
      if (!articleNorm.includes(norm(sentence))) return false;
      if ((sentence.match(/\(/gu) ?? []).length > 3) return false;
      if (sentence.includes('* ')) return false;
      if (/\d{3,4}-\d{3,4}/u.test(sentence) && sentence.length < 80) return false;
      return true;
    };
    const sentences = sentencesOf(raw).filter(prose);
    let changed = false;

    for (const question of data.questions ?? []) {
      const options = (question.o ?? []).map((option) => String(option));
      const answer = options[Number(question.a)] ?? '';
      const distractors = options.filter((option) => option !== answer);
      const evidence = String(question.e ?? '');
      const value = norm(evidence);
      const contaminated = distractors.some((option) => norm(option).length > 2 && value.includes(norm(option)));
      const tooShort = evidence.length < 45;
      if (!contaminated && !tooShort) continue;

      const replacement = plainSentence(sentences, answer, distractors);
      if (!replacement) { stuck += 1; stuckList.push(`${id}:${answers(question)}`); continue; }
      if (replacement !== evidence) {
        question.e = replacement;
        changed = true;
        fixed += 1;
      }
    }

    if (changed && !dry) await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`);
  }

  console.log(`${slug.padEnd(12)} ${String(fixed)} preuve(s) ajustée(s) · ${String(stuck)} à revoir`);
  if (stuckList.length) console.log(`   ${stuckList.slice(0, 8).join(' ')}`);
}

function answers(question) {
  return String((question.o ?? [])[Number(question.a)] ?? '?').slice(0, 40);
}
