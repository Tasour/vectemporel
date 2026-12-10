#!/usr/bin/env node
/**
 * Allonge les preuves trop courtes à partir de l'article lui-même.
 *
 * Une preuve de 25 caractères (« en 1598 ») ne prouve rien : le lecteur ne peut
 * pas vérifier. On remplace la preuve par la **phrase entière** de l'article qui
 * la contient, sans jamais dépasser la borne du validateur (420 caractères).
 * Aucune phrase n'est inventée : elle est recopiée du texte source en cache.
 *
 * Usage : node scripts/extend-evidence.mjs [slug...] [--dry]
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

/** Phrases de l'article, dans l'ordre, avec leur texte d'origine. */
function sentences(text) {
  return text
    .replace(/\s+/gu, ' ')
    .split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý«"])/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 40);
}

for (const slug of targets) {
  const curationDir = path.join('content', 'parcours', slug, 'curation-src');
  const publishedDir = path.join('content', 'parcours', slug, 'curation');
  const files = (await exists(curationDir))
    ? (await readdir(curationDir)).filter((file) => file.endsWith('.json'))
    : [];

  let extended = 0;
  let blocked = 0;

  for (const file of files) {
    const filePath = path.join(curationDir, file);
    const id = file.replace(/\.json$/u, '');
    const cachePath = path.join('.cache', 'parcours', `${id}.txt`);
    if (!await exists(cachePath)) continue;

    const raw = await readFile(filePath, 'utf8');
    const data = JSON.parse(raw);
    const article = sentences(await readFile(cachePath, 'utf8'));
    if (article.length === 0) continue;

    let changed = false;
    for (const question of data.questions ?? []) {
      const evidence = String(question.e ?? '');
      if (evidence.length >= 45) continue;
      const needle = norm(evidence);
      if (needle.length < 8) { blocked += 1; continue; }

      const match = article.find((sentence) => norm(sentence).includes(needle));
      if (!match || match.length > 420) { blocked += 1; continue; }

      question.e = match;
      changed = true;
      extended += 1;
    }

    if (changed && !dry) {
      await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`);
    }
  }

  // Les fichiers publiés sans source compacte sont traités de la même façon.
  if (await exists(publishedDir)) {
    for (const file of (await readdir(publishedDir)).filter((name) => name.endsWith('.json'))) {
      if (await exists(path.join(curationDir, file))) continue;
      const filePath = path.join(publishedDir, file);
      const id = file.replace(/\.json$/u, '');
      const cachePath = path.join('.cache', 'parcours', `${id}.txt`);
      if (!await exists(cachePath)) continue;

      const data = JSON.parse(await readFile(filePath, 'utf8'));
      const article = sentences(await readFile(cachePath, 'utf8'));
      let changed = false;
      for (const question of data.questions ?? []) {
        const evidence = String(question.evidence ?? '');
        if (evidence.length >= 45) continue;
        const needle = norm(evidence);
        if (needle.length < 8) { blocked += 1; continue; }
        const match = article.find((sentence) => norm(sentence).includes(needle));
        if (!match || match.length > 420) { blocked += 1; continue; }
        question.evidence = match;
        changed = true;
        extended += 1;
      }
      if (changed && !dry) await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`);
    }
  }

  console.log(`${slug.padEnd(12)} ${String(extended)} preuve(s) allongée(s) · ${String(blocked)} à revoir à la main`);
}
