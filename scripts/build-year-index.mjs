#!/usr/bin/env node
/**
 * Index des changements visuels de la carte, par dimension de couleur.
 *
 * Pour chaque année, on calcule l'empreinte des champs qui pilotent le rendu
 * (souverain, culture, religion, population) et on la compresse en intervalles
 * contigus : à l'intérieur d'un intervalle, changer d'année ne change **rien**
 * à l'écran, donc rien à télécharger ni à repeindre.
 *
 * Écrit `api/v1/areas/index.json.gz`.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve(import.meta.dirname, '..');
const AREAS = path.join(ROOT, 'api/v1/areas');
const OUT = path.join(AREAS, 'index.json.gz');

const files = fs.readdirSync(AREAS).filter((name) => /^-?\d+\.gz$/.test(name));
const years = files
  .map((name) => Number(name.replace('.gz', '')))
  .sort((a, b) => a - b);

if (years.length === 0) {
  process.stderr.write('aucune donnée d’aire : rien à indexer\n');
  process.exit(1);
}

const FIELDS = {
  ruler: 0,
  culture: 1,
  religion: 2,
  population: 4,
};

/** Empreinte stable et courte d'une liste de valeurs. */
function fingerprint(values) {
  let hash = 2166136261;
  for (const value of values) {
    const text = String(value);
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 31;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const cache = new Map();
function area(year) {
  if (cache.has(year)) return cache.get(year);
  const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(AREAS, `${year}.gz`))).toString('utf8'));
  cache.set(year, parsed);
  if (cache.size > 8) cache.delete(cache.keys().next().value);
  return parsed;
}

function signatures(year) {
  const data = area(year);
  const ids = Object.keys(data).sort();
  const out = {};
  for (const [dimension, index] of Object.entries(FIELDS)) {
    out[dimension] = fingerprint(ids.map((id) => data[id][index]));
  }
  out.all = fingerprint(ids.map((id) => data[id].join('|')));
  return out;
}

const segments = { all: [], ruler: [], culture: [], religion: [], population: [] };
let previous = null;
let previousYear = null;

for (const year of years) {
  const current = signatures(year);
  for (const dimension of Object.keys(segments)) {
    const list = segments[dimension];
    const last = list[list.length - 1];
    const changed = previous === null || previous[dimension] !== current[dimension];
    if (changed || !last) list.push([year, year]);
    else last[1] = year;
  }
  previous = current;
  previousYear = year;
}

const payload = {
  v: 1,
  from: years[0],
  to: previousYear,
  dimensions: segments,
};

const raw = Buffer.from(JSON.stringify(payload), 'utf8');
const gz = zlib.gzipSync(raw, { level: 9 });
fs.writeFileSync(OUT, gz);

process.stdout.write(`années ${String(years[0])} → ${String(previousYear)} (${String(years.length)})\n`);
for (const [dimension, list] of Object.entries(segments)) {
  process.stdout.write(`  ${dimension.padEnd(11)} ${String(list.length).padStart(5)} intervalles\n`);
}
process.stdout.write(`index : ${(gz.length / 1024).toFixed(1)} Ko gzippés → ${path.relative(ROOT, OUT)}\n`);
