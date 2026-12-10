#!/usr/bin/env node
/**
 * Figures emblématiques proposées par l'API de l'application.
 *
 * La carte indexe déjà des personnes par année et par lieu (`type: "p"` dans
 * `api/v1/raw/markers_year_<année>.json`, avec naissance et mort). Pour un bloc,
 * on demande donc : qui vivait cette année-là, près de ce lieu ? C'est la source
 * la plus fiable pour choisir des figures — elle est déjà datée et localisée,
 * et c'est exactement ce que la frise affiche.
 *
 * Le script ne valide rien : il propose des noms, avec leurs dates et leur
 * distance au lieu du bloc. La curation vérifie ensuite le rôle dans l'article.
 *
 * Usage :
 *   node scripts/figures-from-api.mjs france --only sainte-chapelle,jeanne-d-arc
 *   node scripts/figures-from-api.mjs cambodge --limit 6
 */
import { readFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';

const RAW = path.join('api', 'v1', 'raw');
const slug = process.argv[2];
if (!slug) {
  console.error('usage : node scripts/figures-from-api.mjs <slug> [--only id,id] [--limit N]');
  process.exit(1);
}
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > 0 ? new Set(process.argv[onlyArg + 1].split(',')) : null;
const limitArg = process.argv.indexOf('--limit');
const limit = limitArg > 0 ? Number(process.argv[limitArg + 1]) : 5;

const exists = (file) => access(file).then(() => true, () => false);

/** Années réellement présentes dans le miroir, triées. */
const years = (await readdir(RAW))
  .map((file) => /^markers_year_(-?\d+)\.json$/u.exec(file)?.[1])
  .filter((value) => value !== undefined)
  .map(Number)
  .sort((a, b) => a - b);

const cache = new Map();

/** Personnes connues pour une année (fichier le plus proche disponible). */
async function peopleOf(year) {
  if (cache.has(year)) return cache.get(year);
  let best = years[0];
  for (const candidate of years) {
    if (Math.abs(candidate - year) < Math.abs(best - year)) best = candidate;
  }
  let list = [];
  try {
    const raw = JSON.parse(await readFile(path.join(RAW, `markers_year_${String(best)}.json`), 'utf8'));
    list = raw
      .filter((entry) => entry.type === 'p' && entry.name)
      .map((entry) => ({
        name: decodeURIComponent(String(entry.name)),
        birth: Number(entry.year),
        death: Number(entry.end),
        coo: Array.isArray(entry.coo) ? entry.coo : null,
      }))
      .filter((person) => Number.isFinite(person.birth));
  } catch {
    list = [];
  }
  cache.set(year, list);
  return list;
}

/** Distance approximative en degrés, suffisante pour classer. */
function distance(a, b) {
  if (!a || !b) return Number.POSITIVE_INFINITY;
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return Math.sqrt((dx * dx) + (dy * dy));
}

const parcours = JSON.parse(await readFile(path.join('content', 'parcours', `${slug}.json`), 'utf8'));
const blocks = parcours.modules.flatMap((m) => m.chapters.flatMap((c) => c.axes.flatMap((a) => a.blocks)));
const targets = only ? blocks.filter((b) => only.has(b.id)) : blocks;

for (const block of targets) {
  const year = block.focus?.year;
  const place = block.focus?.place;
  if (!Number.isFinite(year)) {
    console.log(`\n== ${block.id} — pas d'année d'ancrage`);
    continue;
  }
  const people = await peopleOf(year);
  const alive = people
    .filter((person) => person.birth <= year && (person.death === 0 || !Number.isFinite(person.death) || person.death >= year))
    .map((person) => ({ ...person, km: distance(place, person.coo) * 111 }))
    .sort((a, b) => a.km - b.km)
    .slice(0, place ? Math.max(limit * 3, 15) : 40)
    .filter((person, index) => index < limit || person.km < 250)
    .slice(0, limit * 2);

  // Croisement avec l'article : une personne citée par le texte du bloc est
  // centrale ; l'API apporte la preuve des dates. Les deux ensemble valent
  // mieux que l'un ou l'autre seul.
  let article = '';
  for (const candidate of [`${block.id}.fr.txt`, `${block.id}.txt`]) {
    const file = path.join('.cache', 'parcours', candidate);
    if (await exists(file)) { article = await readFile(file, 'utf8'); break; }
  }
  const mentions = (name) => {
    if (!article) return 0;
    const pattern = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'gu');
    return (article.match(pattern) ?? []).length;
  };
  const ranked = alive
    .map((person) => ({ ...person, mentions: mentions(person.name) }))
    .sort((a, b) => (b.mentions - a.mentions) || (a.km - b.km));

  console.log(`\n== ${block.id} — ${block.title} (${String(year)}${place ? `, ${place[1].toFixed(1)}/${place[0].toFixed(1)}` : ''})`);
  if (ranked.length === 0) {
    console.log('   aucune personne indexée à cette date');
    continue;
  }
  for (const person of ranked.slice(0, limit)) {
    const span = `${String(person.birth)}–${person.death > 0 ? String(person.death) : '?'}`;
    const where = Number.isFinite(person.km) ? `${Math.round(person.km)} km` : 'lieu inconnu';
    const cited = person.mentions ? ` · ${String(person.mentions)}× dans l'article` : '';
    console.log(`   · ${person.name.padEnd(32)} ${span.padEnd(11)} ${where}${cited}`);
  }
}
