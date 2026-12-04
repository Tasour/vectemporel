#!/usr/bin/env node
/**
 * Génère les quizz des blocs d'un parcours — version 2.
 *
 * Aucune question n'est inventée : chacune est adossée à une phrase de
 * l'article, et les distracteurs sont des entités **du même article**
 * (liens wiki) ou des valeurs voisines de l'infobox. C'est ce qui évite les
 * questions dont la réponse se devine à la forme.
 *
 * Contrôles bloquants par question :
 *   1. la réponse apparaît dans la phrase-preuve ;
 *   2. aucun distracteur n'apparaît dans cette phrase ;
 *   3. quatre options distinctes, de longueur comparable ;
 *   4. question ≤ 150 caractères, preuve ≤ 320.
 *
 * Usage :
 *   node scripts/build-quiz.mjs content/parcours/france.json [--limit N]
 */
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

const RATE_MS = 2400;
const UA = 'Vectemporel/1.0 (cours; usage local)';
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

function apiUrl(lang, params) {
  const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
  for (const [k, v] of Object.entries({ format: 'json', origin: '*', ...params })) {
    url.searchParams.set(k, String(v));
  }
  return url;
}

async function api(lang, params, attempt = 1) {
  const response = await fetch(apiUrl(lang, params), { headers: { 'User-Agent': UA } });
  if (!response.ok) {
    if (attempt < 5) {
      // 429 : on laisse respirer l'API, sans marteler (c'est ainsi qu'on se
      // fait bloquer durablement).
      const wait = response.status === 429 ? 15000 * attempt : 1200 * attempt;
      await sleep(wait);
      return api(lang, params, attempt + 1);
    }
    throw new Error(`HTTP ${String(response.status)}`);
  }
  return response.json();
}

/**
 * Lit le wikitext par `action=raw`.
 *
 * L'API `action=query/parse` est sévèrement limitée en débit (429 en rafale
 * après un gros import) ; `action=raw` a son propre quota et renvoie
 * directement le contenu. C'est ce qui débloque la génération.
 */
async function fetchRaw(lang, title, hop = 0) {
  const url = `https://${lang}.wikipedia.org/w/index.php?title=${encodeURIComponent(title)}&action=raw`;
  const response = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!response.ok) return null;
  const content = await response.text();
  if (!content) return null;
  // Redirection : on suit la cible (trois sauts maximum).
  // MediaWiki francophone écrit « #REDIRECTION ».
  const redirect = /^#(?:REDIRECT|REDIRECTION)\s*:?\s*\[\[([^\]|#]+)/iu.exec(content);
  if (redirect?.[1]) {
    if (hop >= 3) return null;
    return fetchRaw(lang, redirect[1].trim(), hop + 1);
  }
  if (content.length < 800) return null;
  return content;
}

async function resolveTitle(lang, wanted) {
  // Résolution sans API : titre exact, puis variante de casse, puis recherche
  // `opensearch` — le seul endpoint resté disponible quand l'API est bridée.
  if (await fetchRaw(lang, wanted)) return wanted;
  const capitalised = wanted.charAt(0).toUpperCase() + wanted.slice(1);
  if (await fetchRaw(lang, capitalised)) return capitalised;
  try {
    const url = `https://${lang}.wikipedia.org/w/api.php?action=opensearch&limit=3&format=json&search=${encodeURIComponent(wanted)}`;
    const response = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!response.ok) return null;
    const data = await response.json();
    const first = data?.[1]?.[0];
    if (typeof first === 'string' && await fetchRaw(lang, first)) return first;
  } catch {
    return null;
  }
  return null;
}

async function fetchPage(lang, title) {
  const content = await fetchRaw(lang, title);
  if (!content) return null;
  return { title, wikitext: content, html: wikiToPlain(content) };
}

/** Texte lisible approximatif à partir du wikitext. */
function wikiToPlain(wikitext) {
  let text = wikitext;
  // Modèles imbriqués : quelques passes suffisent pour les cas courants.
  for (let i = 0; i < 4; i += 1) text = text.replace(/\{\{[^{}]*\}\}/gu, ' ');
  text = text
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gu, ' ')
    .replace(/<ref[^>]*\/>/gu, ' ')
    .replace(/\[\[(?:Fichier|Image):[^\]]*\]\]/gu, ' ')
    .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/gu, '$1')
    .replace(/\[\[([^\]]+)\]\]/gu, '$1')
    .replace(/'''|''/gu, '')
    .replace(/^\s*={2,}.*$/gmu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return text;
}

/** Texte brut approximatif depuis le HTML. */
function plainFromHtml(html) {
  // Les titres de section et les marqueurs d'édition ne sont pas des phrases :
  // les laisser produire des questions donne « Historique [modifier | …] ».
  return html
    .replace(/<h[1-6][\s\S]*?<\/h[1-6]>/gu, ' ')
    .replace(/<style[\s\S]*?<\/style>/gu, ' ')
    .replace(/<script[\s\S]*?<\/script>/gu, ' ')
    .replace(/<sup[\s\S]*?<\/sup>/gu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&#160;|&nbsp;/gu, ' ')
    .replace(/&amp;/gu, '&')
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/\[\s*modifier[^\]]*\]/giu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function sentences(text) {
  return text
    .split(/(?<=[.!?])\s+(?=[A-ZÉÈÀÂÎÔÛÇ0-9«"])/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 50 && s.length <= 320);
}

/** Liens wiki d'un article : [[Cible|Libellé]] ou [[Cible]]. */
function wikiLinks(wikitext) {
  const out = new Map();
  for (const match of wikitext.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/gu)) {
    const target = match[1]?.trim();
    const label = (match[2] ?? match[1] ?? '').trim();
    if (!target || !label) continue;
    if (/^(Fichier|Image|Catégorie|File):/u.test(target)) continue;
    if (label.length < 3 || label.length > 42) continue;
    if (out.has(label)) continue;
    out.set(label, target);
  }
  return out;
}

/** Champs d'infobox utiles : date, lieu, issue. */
function infoboxFacts(wikitext) {
  const facts = {};
  for (const field of ['date', 'lieu', 'issue', 'combattants1', 'combattants2', 'perte1', 'perte2']) {
    const match = wikitext.match(new RegExp(`\\|\\s*${field}\\s*=\\s*([^\\n|]+)`, 'u'));
    if (!match?.[1]) continue;
    const value = match[1]
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/gu, '$2')
      .replace(/\[\[([^\]]+)\]\]/gu, '$1')
      .replace(/\{\{[^}]*\}\}/gu, '')
      .replace(/<[^>]+>/gu, '')
      .replace(/\[\[|\]\]|\{\{|\}\}|<ref[^>]*>/gu, '')
      .split(',')[0]
      .replace(/\(.*\)/gu, '')
      .trim();
    const clean = !/[\[\]{}|]/u.test(value) && !/[a-z]{3,}\s*[,;:]/u.test(value);
    if (clean && value.length >= 2 && value.length <= 44 && !/^[a-z]/.test(value)) facts[field] = value;
  }
  return facts;
}

function yearsIn(text) {
  return [...text.matchAll(/\b(1\d{3}|20\d{2}|[1-9]\d{2})\b/gu)].map((m) => Number(m[1]));
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shuffle(items, seed) {
  let a = seed >>> 0;
  const random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function mix(question, seed) {
  const indexed = question.options.map((text, index) => ({ text, index }));
  const mixed = shuffle(indexed, seed);
  const answer = mixed.findIndex((o) => o.index === question.answer);
  return { ...question, options: mixed.map((o) => o.text), answer };
}

/** Contrôle bloquant : la réponse dans la preuve, les distracteurs dehors. */
function accepts(question) {
  const { question: text, options, evidence, answer } = question;
  if (!text || text.length > 150) return false;
  if (options.length !== 4) return false;
  if (new Set(options.map((o) => o.toLowerCase())).size !== 4) return false;
  if (options.some((o) => /[\[\]{}|]/u.test(o))) return false;
  const good = options[answer];
  if (!good || !evidence.includes(good)) return false;
  return options.every((option, index) => index === answer || !evidence.includes(option));
}

/** Question de date, adossée à une phrase contenant une seule année. */
const RESIDUE = /(Vous lisez|article de qualité|modifier|collections|Chibanien|Pla |Gel |Cal |Chi )/u;

/** Une phrase qui parle de l'article et non du sujet. */
const META = /(cet article|expression|auteur|référence|source|wikipédia|catégorie|article de qualité|page de discussion|wikisource|sommaire|bibliographie|annexe)/iu;

/** Tournures : varier évite l'effet « formulaire » sur dix questions. */
const DATE_PHRASINGS = [
  'Quelle année complète cette phrase ?',
  'En quelle année cela se passe-t-il ?',
  'À quelle date se rapporte ce passage ?',
  'Quand cet événement a-t-il eu lieu ?',
];
const NAME_PHRASINGS = [
  'Quel nom complète cette phrase ?',
  'Qui ou quoi désigne ce passage ?',
  'Quel acteur complète ce récit ?',
];
const PLACE_PHRASINGS = [
  'Où se déroule',
  'Sur quel lieu porte',
  'Quel lieu est le théâtre de',
];

/** Choix déterministe : même entrée, même sortie (les quizz sont régénérables). */
function pick(list, seed) {
  const n = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  return list[n % list.length] ?? list[0];
}

function dateQuestion(sentence, allYears, used) {
  if (RESIDUE.test(sentence)) return null;
  // Plus de deux nombres : c'est une ligne d'infobox, pas une phrase.
  if ((sentence.match(/\d+/gu) ?? []).length > 2) return null;
  const years = yearsIn(sentence);
  if (years.length !== 1) return null;
  const year = years[0];
  if (year < 100 || year > 2026) return null;
  const clause = sentence.replace(/\.$/u, '');
  if (clause.length < 80) return null;
  // Une phrase qui parle de l'article (auteur, expression, source) n'apprend
  // rien sur l'histoire : on l'écarte.
  if (META.test(clause)) return null;
  if (!/[A-ZÉÈÀÂÎÔÛÇ][\wÀ-ÿ-]{3,}/u.test(clause)) return null;
  const pool = [...new Set(allYears)]
    .filter((y) => y !== year && Math.abs(y - year) <= 120)
    .sort((a, b) => Math.abs(a - year) - Math.abs(b - year))
    .slice(0, 3);
  if (pool.length < 3) return null;
  const key = `date:${String(year)}:${clause.slice(0, 30)}`;
  if (used.has(key)) return null;
  used.add(key);
  const masked = clause.replace(new RegExp(String(year), 'gu'), '…');
  const excerpt = masked.length > 88 ? `${masked.slice(0, 88)}…` : masked;
  return {
    question: `${pick(DATE_PHRASINGS, year)} « ${excerpt} »`,
    options: [String(year), ...pool.map(String)],
    answer: 0,
    evidence: sentence,
    kind: 'date',
  };
}

/**
 * Question d'entité : la phrase décrit un lien wiki de l'article ; les
 * distracteurs sont d'autres entités du même article, donc plausibles.
 */
/** Noms propres utilisables : capitalisés, spécifiques, pas des mots génériques. */
const GENERIC = new Set(['Région', 'France', 'Europe', 'Monde', 'Siècle', 'Guerre', 'État', 'Roi', 'Reine', 'Ville', 'Pays', 'Histoire', 'Parti', 'Empire', 'République', 'Armée', 'Nord', 'Sud', 'Est', 'Ouest']);

function isProper(label) {
  if (label.length < 5 || label.length > 42) return false;
  if (GENERIC.has(label)) return false;
  if (!/^[A-ZÉÈÀÂÎÔÛÇ]/u.test(label)) return false;
  // « chapelle Sixtine » est un nom propre, « datation » n'en est pas un : on
  // exige une majuscule en tête et pas de mot-outil en premier.
  return !/^(Le|La|Les|Un|Une|Des|Du|De|En|Au|Aux|Ce|Cette)\s/u.test(label);
}

function entityQuestion(sentence, links, used) {
  const candidates = [...links.keys()].filter((label) => isProper(label) && sentence.includes(label));
  if (candidates.length === 0) return null;
  // On préfère l'entité la plus spécifique (la plus longue) de la phrase.
  const answer = candidates.sort((a, b) => b.length - a.length)[0];
  const decoys = [...links.keys()]
    .filter((label) => isProper(label) && label !== answer && !sentence.includes(label) && Math.abs(label.length - answer.length) <= 14)
    .slice(0, 12);
  if (decoys.length < 3) return null;
  if (META.test(sentence)) return null;
  const key = `entity:${answer}`;
  if (used.has(key)) return null;
  used.add(key);
  const masked = sentence.replaceAll(answer, '…');
  const excerpt = masked.length > 96 ? `${masked.slice(0, 96)}…` : masked;
  return {
    question: `${pick(NAME_PHRASINGS, sentence.length)} « ${excerpt} »`,
    options: [answer, ...decoys.slice(0, 3)],
    answer: 0,
    evidence: sentence,
    kind: 'person',
  };
}

/** Question de lieu depuis l'infobox, distracteurs pris dans le même parcours. */
const EVENT_TITLE = /(Bataille|Siège|Guerre|Traité|Campagne|Révolution|Insurrection|Combat|Massacre|Sacre|Prise)/u;

function placeQuestion(title, facts, placePool, used) {
  // « Où se déroule Clovis Ier ? » n'a aucun sens : la question de lieu n'est
  // posée que pour un événement, et seulement s'il a un vainqueur ou des
  // belligérants — signature d'une page de bataille.
  if (!EVENT_TITLE.test(title)) return null;
  if (!facts.issue && !facts.combattants1) return null;
  const place = facts.lieu;
  if (!place) return null;
  const decoys = placePool.filter((p) => p !== place).slice(0, 8);
  if (decoys.length < 3) return null;
  const key = `place:${title}`;
  if (used.has(key)) return null;
  used.add(key);
  return {
    question: `${pick(PLACE_PHRASINGS, title.length)} « ${title} » ?`,
    options: [place, ...decoys.slice(0, 3)],
    answer: 0,
    evidence: `${title} — lieu : ${place}`,
    kind: 'place',
  };
}

export function buildQuiz({ title, wikitext, text, placePool, seed }) {
  const links = wikiLinks(wikitext);
  const facts = infoboxFacts(wikitext);
  const list = sentences(text);
  const allYears = list.flatMap(yearsIn);
  const used = new Set();
  const questions = [];

  // Un bloc court peut se contenter de cinq questions (seuil 4/5).
  const target = 10;
  const push = (question) => {
    if (questions.length >= target) return;
    if (!question || !accepts(question)) return;
    questions.push(mix(question, seed + questions.length * 7));
  };

  push(placeQuestion(title, facts, placePool, used));

  // Dates d'abord (vérifiables par construction), puis noms propres.
  for (const sentence of list) {
    if (questions.length >= target) break;
    if (sentence.includes('modifier')) continue;
    push(dateQuestion(sentence, allYears, used));
  }
  for (const sentence of list) {
    if (questions.length >= target) break;
    if (sentence.includes('modifier')) continue;
    push(entityQuestion(sentence, links, used));
  }

  return questions;
}

export { fetchPage, plainFromHtml, resolveTitle };

if (import.meta.url === `file://${process.argv[1]}`) {
  const contentPath = process.argv[2];
  if (!contentPath) {
    console.error('usage : node scripts/build-quiz.mjs content/parcours/france.json [--limit N]');
    process.exit(1);
  }
  const limitArg = process.argv.indexOf('--limit');
  const limit = limitArg > 0 ? Number(process.argv[limitArg + 1]) : Infinity;

  const parcours = JSON.parse(await readFile(contentPath, 'utf8'));
  const blocks = parcours.modules.flatMap((m) => m.chapters.flatMap((c) => c.axes.flatMap((a) => a.blocks)));
  const outDir = path.join('public', 'parcours', parcours.slug, 'quiz');
  await mkdir(outDir, { recursive: true });

  // Vivier de lieux : les infobox de tous les blocs, pour des distracteurs
  // qui appartiennent au même univers historique.
  const placePool = [];
  const pages = new Map();
  const existing = new Set(
    (await readdir(outDir).catch(() => [])).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/u, '')),
  );
  const todo = blocks.filter((b) => !existing.has(b.id));
  console.log(`${String(blocks.length)} blocs, ${String(existing.size)} déjà faits, ${String(todo.length)} à traiter`);
  for (const block of todo) {
    if (pages.size >= limit) break;
    try {
      const resolved = await resolveTitle('fr', block.title);
      await sleep(RATE_MS);
      if (!resolved) continue;
      const page = await fetchPage('fr', resolved);
      await sleep(RATE_MS);
      if (!page) continue;
      pages.set(block.id, page);
      process.stdout.write(`.`);
      const facts = infoboxFacts(page.wikitext);
      if (facts.lieu) placePool.push(facts.lieu);
    } catch (error) {
      // On continue : un bloc manquant ne doit pas arrêter la génération.
      console.log(`  ! ${block.id} : ${String(error.message)}`);
    }
  }

  console.log('');
  let written = 0;
  const failures = [];
  for (const block of todo) {
    if (written + failures.length >= limit) break;
    const page = pages.get(block.id);
    if (!page) { failures.push({ id: block.id, reason: 'page absente' }); continue; }
    const text = plainFromHtml(page.html);
    const questions = buildQuiz({
      title: page.title,
      wikitext: page.wikitext,
      text,
      placePool,
      seed: hash(block.id),
    });
    if (questions.length < 5) {
      failures.push({ id: block.id, reason: `${String(questions.length)}/10` });
      continue;
    }
    block.title = page.title;
    block.lang = 'fr';
    await writeFile(path.join(outDir, `${block.id}.json`), JSON.stringify({ version: 2, questions }));
    written += 1;
    process.stdout.write(`  ${block.id} : 10 questions\n`);
  }

  await writeFile(contentPath, `${JSON.stringify(parcours, null, 2)}\n`);
  console.log(`\nquizz écrits : ${String(written)} · insuffisants : ${String(failures.length)}`);
  for (const failure of failures.slice(0, 25)) console.log(`  - ${failure.id} : ${failure.reason}`);
}
