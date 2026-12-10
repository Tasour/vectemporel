#!/usr/bin/env node
/**
 * Outil d'aide à la curation : affiche les faits candidats d'un bloc.
 *
 * Ne publie rien, n'écrit rien. Sert à lire vite un article pour en tirer dix
 * questions : on y voit les phrases utiles (datées, définitoires, chiffrées)
 * et le bruit à éviter (bibliographie, phrases cassées, résidus).
 *
 * Usage :
 *   node scripts/facts.mjs guerre-des-gaules vercingetorix
 *   node scripts/facts.mjs --all            (liste les blocs sans curation)
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const cacheDir = path.join('.cache', 'parcours');
const curationDir = path.join('content', 'parcours', 'france', 'curation');

const ids = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const maxArg = process.argv.find((arg) => arg.startsWith('--max='));
const MAX = maxArg ? Number(maxArg.split('=')[1]) : 40;

if (process.argv.includes('--all')) {
  const files = (await readdir(cacheDir)).filter((f) => f.endsWith('.source.md'));
  const done = new Set(
    (await readdir(curationDir).catch(() => [])).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/u, '')),
  );
  for (const file of files) {
    const id = file.replace(/\.source\.md$/u, '');
    if (!done.has(id)) console.log(id);
  }
  process.exit(0);
}

const BIBLIO = /(ISBN|Presses?\b|Éditions?\b|Errance|Payot|Gallimard|Seuil|Flammarion|Perrin|Belin|Hachette|Armand Colin|PUF\b|CNRS|lire en ligne|périodique|revue\b|thèse|maîtrise|ouvrage|édition|paru)/iu;
const RESIDUE = /\[\[|\]\]|\{\{|\}\}|<ref|modifier|={2,}/iu;
const DATE_PUB = /\b\d{4}\s*[,;]\s*(?:p\.|pp\.|\d)/u;

/** Une phrase est utilisable comme preuve si elle est complète et propre. */
function usable(sentence) {
  const s = sentence.trim();
  return s.length >= 40
    && s.length <= 415
    && !BIBLIO.test(s)
    && !DATE_PUB.test(s)
    && !RESIDUE.test(s)
    && !/[,;:]\s*(?:de|du|des|le|la|les|en|au)?\s*[,;]/iu.test(s)
    && !/\b(?:du|de la|des|le|la|les|au|aux|et|ou)\s*[,.;]$/iu.test(s)
    && !/\s[,.;]/u.test(s)
    && /[.!?»"]$/u.test(s);
}

function sentences(text) {
  return text
    .replace(/\n+/gu, ' ')
    .split(/(?<=[.!?])\s+(?=[A-ZÀ-ÖØ-Þ])/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

for (const id of ids) {
  const file = path.join(cacheDir, `${id}.source.md`);
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    console.log(`## ${id} — SOURCE ABSENTE`);
    continue;
  }
  const lines = text.split('\n');
  const head = lines.slice(0, 6).filter((l) => l.startsWith('#') || l.startsWith('- ')).join('\n');
  const body = lines.filter((l) => !/^[-#]/u.test(l)).join('\n');
  console.log(`\n=== ${id} ===`);
  console.log(head);
  const list = sentences(body);
  const facts = list.filter(usable);
  const dated = facts.filter((s) => /\b-?\d{1,4}\b/u.test(s));
  const other = facts.filter((s) => !dated.includes(s));
  console.log(`\n--- phrases datées (${String(dated.length)}) ---`);
  dated.slice(0, MAX).forEach((s, i) => console.log(`D${String(i + 1)}. ${s}`));
  console.log(`\n--- autres faits (${String(other.length)}) ---`);
  other.slice(0, MAX).forEach((s, i) => console.log(`F${String(i + 1)}. ${s}`));
  const rejected = list.filter((s) => !usable(s) && s.length > 30);
  console.log(`\n--- écartées (${String(rejected.length)}, ne pas citer) ---`);
  rejected.slice(0, 4).forEach((s) => console.log(`x ${s.slice(0, 150)}`));
}
