#!/usr/bin/env node
/**
 * Propose une preuve plus longue pour les questions signalées.
 *
 * Pour chaque question dont la preuve est trop courte, on affiche les phrases de
 * l'article qui contiennent la bonne réponse sans contenir aucun leurre. Rien
 * n'est écrit : on choisit, ou l'on corrige à la main.
 *
 * Usage : node scripts/suggest-evidence.mjs <slug> [--apply]
 */
import { readFile, writeFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const slug = args.find((arg) => !arg.startsWith('-'));
if (!slug) {
  console.error('usage : node scripts/suggest-evidence.mjs <slug> [--apply]');
  process.exit(1);
}

const exists = (file) => access(file).then(() => true, () => false);
const norm = (value) => String(value)
  .normalize('NFC')
  .replace(/[’‘´]/gu, "'")
  .replace(/[–—−]/gu, '-')
  .replace(/\u00a0/gu, ' ')
  .replace(/\s+/gu, ' ')
  .trim()
  .toLowerCase();

const BIBLIO = /\b(Paris\s*,?\s*[A-ZÉÈ][a-zéèêàâç]+\s*,\s*\d{4}|éd\.\s*\d{4}|ISBN)\b/u;

function sentencesOf(text) {
  return text
    .replace(/\s+/gu, ' ')
    .split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý«"])/u)
    .map((sentence) => sentence.trim());
}

const curationDir = path.join('content', 'parcours', slug, 'curation-src');
let fixed = 0;
let left = 0;

for (const file of (await readdir(curationDir)).filter((name) => name.endsWith('.json'))) {
  const id = file.replace(/\.json$/u, '');
  const cachePath = path.join('.cache', 'parcours', `${id}.txt`);
  if (!await exists(cachePath)) continue;

  const filePath = path.join(curationDir, file);
  const data = JSON.parse(await readFile(filePath, 'utf8'));
  const raw = await readFile(cachePath, 'utf8');
  const flat = norm(raw);
  const sentences = sentencesOf(raw);
  let changed = false;

  (data.questions ?? []).forEach((question, index) => {
    const evidence = String(question.e ?? '');
    if (evidence.length >= 45) return;
    const options = (question.o ?? []).map((option) => String(option));
    const answer = options[Number(question.a)] ?? '';
    const distractors = options.filter((option) => option !== answer).map(norm).filter((option) => option.length > 2);

    const candidates = sentences.filter((sentence) => {
      const value = norm(sentence);
      if (sentence.length < 45 || sentence.length > 320) return false;
      if (!value.includes(norm(answer))) return false;
      if (distractors.some((option) => value.includes(option))) return false;
      if (BIBLIO.test(sentence)) return false;
      if ((sentence.match(/\(/gu) ?? []).length > 3) return false;
      if (sentence.includes('* ')) return false;
      // La phrase doit exister littéralement dans l'article.
      return flat.includes(value);
    });

    if (candidates.length === 0) { left += 1; return; }

    const best = candidates.sort((a, b) => a.length - b.length)[0];
    console.log(`\n${id} Q${String(index + 1)} — « ${answer} »`);
    console.log(`   actuel : ${evidence}`);
    for (const candidate of candidates.slice(0, 3)) console.log(`   → ${candidate}`);

    if (apply && best) {
      question.e = best;
      changed = true;
      fixed += 1;
    }
  });

  if (changed) await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

console.log(`\n${slug} : ${String(fixed)} remplacée(s)${apply ? '' : ' (mode proposition)'} · ${String(left)} sans candidat`);
