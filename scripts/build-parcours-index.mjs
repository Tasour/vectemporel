#!/usr/bin/env node
/**
 * Publie la liste des parcours disponibles.
 *
 * Lit chaque `public/parcours/<slug>/index.json` déjà assemblé et écrit
 * `public/parcours/index.json`, que la page d'accueil des cours charge. Les
 * compteurs viennent du parcours lui-même : rien n'est saisi à la main, donc
 * la liste ne peut pas mentir sur ce qu'elle propose.
 *
 * Usage : node scripts/build-parcours-index.mjs
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.join('public', 'parcours');
const entries = [];

for (const entry of await readdir(root, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const file = path.join(root, entry.name, 'index.json');
  let parcours;
  try {
    parcours = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    continue;
  }
  const stats = parcours.stats ?? {};
  entries.push({
    slug: parcours.slug ?? entry.name,
    title: parcours.title,
    subtitle: parcours.subtitle ?? '',
    version: parcours.version ?? 1,
    modules: stats.modules ?? 0,
    chapters: stats.chapters ?? 0,
    blocks: stats.blocks ?? 0,
    playable: stats.playable ?? 0,
    minutes: stats.minutes ?? 0,
  });
}

entries.sort((a, b) => a.title.localeCompare(b.title, 'fr'));

const payload = { count: entries.length, parcours: entries };
await writeFile(path.join(root, 'index.json'), `${JSON.stringify(payload, null, 2)}\n`);
console.log(`${String(entries.length)} parcours publiés : ${entries.map((e) => `${e.slug} (${String(e.blocks)} blocs)`).join(', ')}`);
