#!/usr/bin/env node
/**
 * Liste de travail pour la curation d'un parcours.
 *
 * Écrit `docs/curation-<slug>.md` : pour chaque bloc, l'identifiant, le titre de
 * l'article, l'objectif du bloc et le fichier à produire. Les agents de curation
 * travaillent à partir de cette liste, sans relire le JSON complet.
 *
 * Usage : node scripts/curation-todo.mjs <slug>
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const slug = process.argv[2];
if (!slug) {
  console.error('usage : node scripts/curation-todo.mjs <slug>');
  process.exit(1);
}

const parcours = JSON.parse(await readFile(path.join('content', 'parcours', `${slug}.json`), 'utf8'));
const rows = [];

for (const module of parcours.modules) {
  rows.push(`\n## ${module.title} (${String(module.from)} → ${String(module.to)})\n`);
  for (const chapter of module.chapters) {
    for (const axis of chapter.axes) {
      for (const block of axis.blocks) {
        const done = existsSync(path.join('content', 'parcours', slug, 'curation', `${block.id}.json`));
        const src = existsSync(path.join('.cache', 'parcours', `${block.id}.txt`));
        rows.push(
          `- ${done ? '✓' : '·'} \`${block.id}\` — **${block.title}** — ${block.objective}`
          + `${src ? '' : ' — ⚠ source absente'}`,
        );
      }
    }
  }
}

const body = `# Curation — ${parcours.title}\n\n${rows.join('\n')}\n`;
await writeFile(path.join('docs', `curation-${slug}.md`), body);
const total = rows.filter((row) => row.startsWith('- ')).length;
const done = rows.filter((row) => row.startsWith('- ✓')).length;
console.log(`${slug} : ${String(done)}/${String(total)} curés → docs/curation-${slug}.md`);
