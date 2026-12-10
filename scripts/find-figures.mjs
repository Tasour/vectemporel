#!/usr/bin/env node
/**
 * Repère les figures emblématiques d'un bloc.
 *
 * Un cours n'apprend pas que des dates : il attache une période à des visages.
 * Ce script propose, pour chaque bloc, les personnes réellement présentes dans
 * l'article, avec leur rôle et la phrase qui les prouve. Il ne décide pas à la
 * place de l'auteur : il donne des candidats vérifiables.
 *
 * Détection, dans cet ordre :
 *   1. l'introduction et l'infobox (les personnes centrales y figurent) ;
 *   2. la fréquence des mentions dans tout l'article ;
 *   3. les rôles repérés dans le texte (« roi », « président », « général »…).
 * Les non-personnes sont écartées : peuples, cultures, dynasties, espèces.
 *
 * Usage :
 *   node scripts/find-figures.mjs france --only prehistoire-de-la-france
 *   node scripts/find-figures.mjs cambodge --json
 */
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const slug = process.argv[2];
if (!slug) {
  console.error('usage : node scripts/find-figures.mjs <slug> [--only id,id] [--json]');
  process.exit(1);
}
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > 0 ? new Set(process.argv[onlyArg + 1].split(',')) : null;
const asJson = process.argv.includes('--json');

/** Mots qui trahissent un rôle individuel. */
const ROLES = [
  ['empereur', /empereur|impératrice/iu],
  ['roi', /\broi\b|\breine\b/iu],
  ['président', /président|présidente/iu],
  ['premier ministre', /Premier ministre/iu],
  ['général', /général|maréchal/iu],
  ['fondateur', /fondat|créateur/iu],
  ['découvreur', /découvr|inventeur/iu],
  ['archéologue', /archéologue|préhistorien|fouilleur/iu],
  ['moine', /moine|bonze|patriarche/iu],
  ['écrivain', /écrivain|poète|auteur/iu],
];

/** Collectifs et espèces : ce ne sont pas des figures. */
const NOT_PERSON = /\b(peuples?|cultures?|dynastie|civilisation|empire|royaume|hommes? de|homo|espèce|tribus?|clans?|armée|parti|khmers? rouges|celtes|gaulois)\b/iu;

const cacheDir = path.join('.cache', 'parcours');
const figureCache = path.join('.cache', 'figures');
const UA = 'Vectemporel-parcours/1.0 (https://github.com/Tasour/vectemporel)';

/**
 * Une personne a des catégories de naissance sur Wikipédia : c'est le signal le
 * plus fiable pour écarter les lieux (« Dordogne »), les périodes
 * (« Magdalénien ») et les cultures (« Celtes ») que le texte cite autant.
 */
async function isPerson(name) {
  const file = path.join(figureCache, `${name.replace(/[^\p{L}\p{N}]+/gu, '_')}.json`);
  try {
    return JSON.parse(await readFile(file, 'utf8')).person;
  } catch {
    // pas en cache
  }
  const url = new URL('https://fr.wikipedia.org/w/api.php');
  url.searchParams.set('action', 'query');
  url.searchParams.set('format', 'json');
  url.searchParams.set('prop', 'categories');
  url.searchParams.set('cllimit', '80');
  url.searchParams.set('redirects', '1');
  url.searchParams.set('titles', name);
  let person = false;
  try {
    const response = await fetch(url, { headers: { 'user-agent': UA } });
    if (response.ok) {
      const data = await response.json();
      const page = Object.values(data?.query?.pages ?? {})[0];
      const categories = (page?.categories ?? []).map((c) => c.title);
      person = page?.missing === undefined
        && categories.some((title) => /Catégorie:Naissance (en|au|vers|dans|à)/u.test(title));
    }
  } catch {
    person = false;
  }
  await mkdir(figureCache, { recursive: true });
  await writeFile(file, JSON.stringify({ name, person }));
  return person;
}
const parcours = JSON.parse(await readFile(path.join('content', 'parcours', `${slug}.json`), 'utf8'));
const blocks = parcours.modules.flatMap((m) => m.chapters.flatMap((c) => c.axes.flatMap((a) => a.blocks)));
const targets = only ? blocks.filter((b) => only.has(b.id)) : blocks;

/** Texte de l'article : version française si elle existe (elle fait foi). */
async function articleText(id) {
  for (const candidate of [`${id}.fr.txt`, `${id}.txt`]) {
    try {
      return await readFile(path.join(cacheDir, candidate), 'utf8');
    } catch {
      // suivant
    }
  }
  return null;
}

/**
 * Candidats : un nom propre répété, écrit avec une majuscule initiale, qui
 * n'est pas un nom de lieu courant et que le texte rattache à un rôle.
 */
export function candidatesOf(text) {
  const counts = new Map();
  const sentences = text.split(/(?<=[.!?])\s+/u);

  // Noms composés éventuels (« Jayavarman VII », « Hô Chi Minh »).
  const namePattern = /\b([A-ZÀ-Ý][\p{L}'’-]+(?:\s+(?:de|du|d'|van|von)?\s*[A-ZÀ-Ý][\p{L}'’-]+){0,2})\b/gu;

  for (const sentence of sentences) {
    for (const match of sentence.matchAll(namePattern)) {
      const name = match[1].trim();
      if (name.length < 4 || name.length > 40) continue;
      if (NOT_PERSON.test(name)) continue;
      if (/^(Le|La|Les|Un|Une|Des|En|Au|Aux|Il|Elle|Ils|Elles|Ce|Cette|Ces|Son|Sa|Ses|Dans|Sur|Pour|Après|Avant|Vers|Entre|Selon|Mais|Cependant|Toutefois|Ainsi|Puis|Alors|Lors|Depuis|Jusqu|Lorsqu|Quand|Comme|Apres)$/u.test(name)) continue;
      const entry = counts.get(name) ?? { name, count: 0, role: null, sentence: null };
      entry.count += 1;
      if (!entry.role) {
        for (const [role, pattern] of ROLES) {
          if (pattern.test(sentence)) { entry.role = role; break; }
        }
      }
      if (!entry.sentence) entry.sentence = sentence.trim().slice(0, 300);
      counts.set(name, entry);
    }
  }

  // Le début de l'article pèse double : c'est là que sont les figures centrales.
  const intro = sentences.slice(0, 6).join(' ');
  return [...counts.values()]
    .map((entry) => ({ ...entry, intro: intro.includes(entry.name) }))
    .filter((entry) => entry.count >= 2 || entry.intro)
    .sort((a, b) => (Number(b.intro) - Number(a.intro)) || (b.count - a.count))
    .slice(0, 8);
}

const rows = [];
for (const block of targets) {
  const text = await articleText(block.id);
  if (!text) {
    rows.push({ id: block.id, title: block.title, figures: [], reason: 'source absente' });
    continue;
  }
  const raw = candidatesOf(text).slice(0, 14);
  const figures = [];
  for (const candidate of raw) {
    if (await isPerson(candidate.name)) figures.push(candidate);
    if (figures.length >= 4) break;
  }
  rows.push({ id: block.id, title: block.title, objective: block.objective, figures });
}

if (asJson) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  for (const row of rows) {
    console.log(`\n== ${row.id} — ${row.title}`);
    if (row.reason) { console.log(`   (${row.reason})`); continue; }
    if (row.figures.length === 0) { console.log('   aucune figure détectée'); continue; }
    for (const figure of row.figures.slice(0, 5)) {
      console.log(`   ${figure.intro ? '★' : '·'} ${figure.name} — ${figure.role ?? 'rôle à préciser'} (${String(figure.count)} mentions)`);
    }
  }
}

// Couverture des quizz déjà publiés, pour situer le travail restant.
const quizDir = path.join('public', 'parcours', slug, 'quiz');
let withFigure = 0;
let total = 0;
try {
  for (const file of (await readdir(quizDir)).filter((f) => f.endsWith('.json'))) {
    const quiz = JSON.parse(await readFile(path.join(quizDir, file), 'utf8'));
    total += 1;
    if (quiz.questions.some((q) => q.figure)) withFigure += 1;
  }
  if (total) console.log(`\ncouverture « figure » : ${String(withFigure)}/${String(total)} blocs`);
} catch {
  // pas encore de quizz publiés
}
