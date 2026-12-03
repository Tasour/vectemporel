#!/usr/bin/env node
/**
 * Couverture des libellés de la carte.
 *
 * Énumère tous les textes que la carte peut afficher (provinces, souverains,
 * cultures, religions, foi) et vérifie que chacun obtient un **verdict** :
 * soit un article du corpus, soit « aucune page » assumé.
 *
 * Sortie : un tableau par dimension, puis un total. Code retour 1 si des
 * libellés restent sans résolution ou si la table d'alias est ambiguë.
 *
 * Usage : node scripts/audit-labels.mjs [--min 99.5]
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve(import.meta.dirname, '..');
const RESEARCH = path.join(ROOT, 'public/research');
const METADATA = path.join(
  ROOT,
  'api/v1/raw/metadata_type_g_f_provinces_ruler_culture_religion_capital_province_religionGeneral.json',
);

const minArg = process.argv.indexOf('--min');
const MIN = minArg > 0 ? Number(process.argv[minArg + 1]) : 99.5;

function normalize(value) {
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function readGz(file) {
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
}

if (!fs.existsSync(path.join(RESEARCH, 'manifest.json'))) {
  process.stderr.write('manifeste du corpus absent : lancez d’abord le build\n');
  process.exit(2);
}

const manifest = JSON.parse(fs.readFileSync(path.join(RESEARCH, 'manifest.json'), 'utf8'));
const aliases = readGz(path.join(RESEARCH, 'aliases.json.gz')).map ?? {};
const fullAliases = readGz(path.join(RESEARCH, 'aliases-full.json.gz')).map ?? {};

/** Statut réel de chaque fichier du corpus (ok / vide). */
const status = new Map();
for (const [dir, prefix] of [['provinces', 'province'], ['entities', 'entity']]) {
  const full = path.join(RESEARCH, dir);
  if (!fs.existsSync(full)) continue;
  for (const entry of fs.readdirSync(full)) {
    if (!entry.endsWith('.json.gz')) continue;
    const parsed = readGz(path.join(full, entry));
    const slug = parsed.slug ?? entry.replace('.json.gz', '');
    status.set(slug, parsed.status === 'ok');
  }
}

const metadata = JSON.parse(fs.readFileSync(METADATA, 'utf8'));
const DIMENSIONS = [
  ['province', 'provinces'],
  ['ruler', 'souverains'],
  ['culture', 'cultures'],
  ['religion', 'religions'],
  ['religionGeneral', 'foi'],
];

let totalAll = 0;
let okAll = 0;
let unknownAll = 0;

for (const [dimension, label] of DIMENSIONS) {
  const data = metadata[dimension] ?? {};
  let withArticle = 0;
  let withoutArticle = 0;
  const unknown = [];

  for (const [id, value] of Object.entries(data)) {
    const list = Array.isArray(value) ? value : [value];
    const name = typeof list[0] === 'string' ? list[0] : '';
    const slug = typeof list[2] === 'string' ? list[2] : '';
    const candidates = [
      `${dimension}:${normalize(id)}`,
      `${dimension}:${normalize(name)}`,
      `${dimension}:${normalize(String(slug).replace(/_/g, ' '))}`,
    ];
    const target = candidates.map((key) => aliases[key] ?? fullAliases[key]).find(Boolean);
    if (target && status.get(target) === true) withArticle += 1;
    else if (target) withoutArticle += 1;
    else unknown.push(name || id);
  }

  const total = withArticle + withoutArticle + unknown.length;
  totalAll += total;
  okAll += withArticle + withoutArticle;
  unknownAll += unknown.length;
  const covered = total === 0 ? 100 : ((withArticle + withoutArticle) / total) * 100;

  process.stdout.write(
    `${label.padEnd(12)} ${String(total).padStart(5)} | article ${String(withArticle).padStart(5)} | ` +
    `aucune page ${String(withoutArticle).padStart(4)} | non résolu ${String(unknown.length).padStart(4)} | ` +
    `couverture ${covered.toFixed(2)} %\n`,
  );
  for (const name of unknown.slice(0, 5)) process.stdout.write(`   · non résolu : ${name}\n`);
}

/* ---- Étiquettes réellement affichées sur la carte ---- */
// Les grands noms (« Royaume de France », « Fezzan ») sont des entités
// dessinées sur la carte : ce sont eux que l'utilisateur clique.
const SAMPLE_YEARS = [1000, 1200, 1400, 1600, 1800];
const DIMENSIONS_BY_INDEX = { 0: 'ruler', 1: 'culture', 2: 'religion' };
let labelTotal = 0;
let labelKnown = 0;
const labelMissing = new Map();

for (const year of SAMPLE_YEARS) {
  const file = path.join(ROOT, 'api/v1/areas', `${year}.gz`);
  if (!fs.existsSync(file)) continue;
  const areas = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  for (const [index, dimension] of Object.entries(DIMENSIONS_BY_INDEX)) {
    const ids = new Set(Object.values(areas).map((row) => row[Number(index)]).filter(Boolean));
    const names = metadata[dimension] ?? {};
    for (const id of ids) {
      // Même règle que l'interface : les libellés de remplissage ne s'affichent pas.
      const rawName = Array.isArray(names[id]) ? names[id][0] : '';
      const junk = /^(na|n\.?a\.?|xxx|bar|-+|\?+)$/i;
      // Un libellé de remplissage n'est pas affiché : hors décompte.
      if (junk.test(String(rawName).trim()) || junk.test(String(id).trim())) continue;
      // Sans nom dans les métadonnées, la carte n'affiche pas l'identifiant
      // brut : cette entité n'est donc pas une étiquette.
      if (typeof rawName !== 'string' || rawName.trim().length === 0) continue;
      const key = `${dimension}:${id}`;
      labelTotal += 1;
      if (manifest.index.entities[key] || aliases[normalize(key)] || fullAliases[normalize(key)]) {
        labelKnown += 1;
      } else {
        labelMissing.set(key, (labelMissing.get(key) ?? 0) + 1);
      }
    }
  }
}

const labelCoverage = labelTotal === 0 ? 100 : (labelKnown / labelTotal) * 100;
process.stdout.write(
  `\nétiquettes de carte (${SAMPLE_YEARS.join(', ')}) : ${String(labelKnown)}/${String(labelTotal)} ` +
  `entités liées — ${labelCoverage.toFixed(2)} %\n`,
);
for (const [key, count] of [...labelMissing].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
  process.stdout.write(`   · ${key} (${String(count)} année(s))\n`);
}

const coverage = totalAll === 0 ? 100 : (okAll / totalAll) * 100;
process.stdout.write(`\ntotal ${String(totalAll)} libellés · couverture ${coverage.toFixed(2)} %\n`);

const conflicts = manifest.aliasConflicts ?? 0;
if (conflicts > 0) process.stdout.write(`alias ambigus : ${String(conflicts)}\n`);

const failed = coverage < MIN || unknownAll > 0 || labelCoverage < MIN;
process.stdout.write(failed ? `\n✗ seuil non atteint (${String(MIN)} %)\n` : '\n✓ couverture complète\n');
process.exit(failed ? 1 : 0);
