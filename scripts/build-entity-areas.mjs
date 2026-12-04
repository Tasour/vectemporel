#!/usr/bin/env node
/* Construit les séries d'aire par entité, par année.
 *
 * Pour chaque année et chaque province, on connaît son souverain, sa culture
 * et sa religion (fichiers `areas/*.gz`). En sommant l'aire des provinces qui
 * portent une entité, on obtient la surface qu'elle occupe à cette date.
 *
 * Sortie : `public/api/v1/entity-areas.json.gz`, en escalier (seules les
 * années où la surface change), format `{ v, e: { "ruler:id": [[an, km2], …] } }`.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AREAS_DIR = path.join(ROOT, 'api/v1/areas');
const META_FILE = path.join(
  ROOT,
  'api/v1/raw/metadata_type_g_f_provinces_ruler_culture_religion_capital_province_religionGeneral.json',
);
// À la racine du miroir : le déploiement copie `api/` tel quel.
const OUT_FILE = path.join(ROOT, 'api/v1/entity-areas.json.gz');
const VERSION = 1;
const EARTH_R2 = 6371008.8 ** 2;

/** Aire sphérique d'un anneau (m²), formule de Chamberlain & Duquette. */
function ringArea(ring) {
  let total = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [lon1, lat1] = ring[i];
    const [lon2, lat2] = ring[i + 1];
    total += ((lon2 - lon1) * Math.PI) / 180
      * (2 + Math.sin((lat1 * Math.PI) / 180) + Math.sin((lat2 * Math.PI) / 180));
  }
  return Math.abs((total * EARTH_R2) / 2);
}

function provinceAreas() {
  const raw = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
  const features = raw.provinces?.features ?? [];
  const areas = new Map();
  for (const feature of features) {
    const name = feature.properties?.name;
    if (!name) continue;
    const geometry = feature.geometry;
    if (!geometry) continue;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    let area = 0;
    for (const polygon of polygons) {
      // L'anneau extérieur, moins les trous.
      for (let i = 0; i < polygon.length; i += 1) {
        const value = ringArea(polygon[i]);
        area += i === 0 ? value : -value;
      }
    }
    areas.set(name, area / 1e6); // km²
  }
  return areas;
}

function yearOf(file) {
  const match = /(-?\d+)\.gz$/.exec(file);
  return match ? Number(match[1]) : null;
}

function build() {
  const areas = provinceAreas();
  const files = fs.readdirSync(AREAS_DIR)
    .filter((file) => file.endsWith('.gz') && /^-?\d+\.gz$/.test(file))
    .map((file) => ({ file, year: yearOf(file) }))
    .filter((entry) => entry.year !== null)
    .sort((a, b) => a.year - b.year);

  // entityKey -> Map(année -> km²)
  const series = new Map();
  const dimensions = [['ruler', 0], ['culture', 1], ['religion', 2]];
  let touched = 0;

  for (const { file, year } of files) {
    const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(AREAS_DIR, file))).toString('utf8'));
    const sums = new Map();
    for (const [province, values] of Object.entries(data)) {
      const area = areas.get(province);
      if (!area) continue;
      for (const [dimension, index] of dimensions) {
        const id = values?.[index];
        if (!id) continue;
        const key = `${dimension}:${id}`;
        sums.set(key, (sums.get(key) ?? 0) + area);
      }
    }
    for (const [key, total] of sums) {
      let points = series.get(key);
      if (!points) { points = []; series.set(key, points); }
      const rounded = Math.round(total);
      if (points.length === 0 || points[points.length - 1][1] !== rounded) {
        points.push([year, rounded]);
      }
    }
    touched += 1;
  }

  const output = { v: VERSION, e: Object.fromEntries(series) };
  const raw = JSON.stringify(output);
  const gzipped = zlib.gzipSync(Buffer.from(raw), { level: 9 });
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, gzipped);

  const byDimension = new Map();
  for (const key of series.keys()) {
    const dimension = key.split(':')[0];
    byDimension.set(dimension, (byDimension.get(dimension) ?? 0) + 1);
  }

  console.log(`années traitées      ${touched}`);
  console.log(`entités avec série   ${series.size}`);
  for (const [dimension, count] of byDimension) console.log(`  ${dimension.padEnd(18)} ${count}`);
  console.log(`points totaux        ${[...series.values()].reduce((n, p) => n + p.length, 0)}`);
  console.log(`fichier              ${(gzipped.length / 1024).toFixed(1)} Ko gz (${(raw.length / 1048576).toFixed(2)} Mo brut)`);
}

build();
