#!/usr/bin/env node
/**
 * Retire du corpus les fichiers qui ne sont plus référencés par le manifeste.
 *
 * Les changements de règle (slug par identifiant, versions successives)
 * laissent des fichiers orphelins dans `public/research` : ils sont publiés
 * pour rien et alourdissent le site. Ce script ne supprime que ce que le
 * manifeste courant ignore.
 *
 * Usage : node scripts/prune-research.mjs [--dry]
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const RESEARCH = path.join(ROOT, 'public/research');
const dry = process.argv.includes('--dry');

const manifest = JSON.parse(fs.readFileSync(path.join(RESEARCH, 'manifest.json'), 'utf8'));
const keep = new Set([
  ...Object.values(manifest.index.provinces ?? {}),
  ...Object.values(manifest.index.entities ?? {}),
].map((slug) => `${slug}.json.gz`));

let removed = 0;
let bytes = 0;

for (const dir of ['provinces', 'entities']) {
  const full = path.join(RESEARCH, dir);
  if (!fs.existsSync(full)) continue;
  for (const entry of fs.readdirSync(full)) {
    if (!entry.endsWith('.json.gz')) continue;
    if (keep.has(entry)) continue;
    const file = path.join(full, entry);
    const size = fs.statSync(file).size;
    removed += 1;
    bytes += size;
    if (!dry) fs.unlinkSync(file);
  }
}

process.stdout.write(
  `${dry ? 'à retirer' : 'retirés'} : ${String(removed)} fichiers, ${(bytes / 1048576).toFixed(1)} Mo\n`,
);
process.stdout.write(`conservés : ${String(keep.size)} référencés par le manifeste\n`);
