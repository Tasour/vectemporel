#!/usr/bin/env node
/**
 * Prépare les sources locales des quizz du parcours.
 *
 * Pour chaque bloc :
 *   - résout le titre Wikipédia et télécharge le wikitext brut ;
 *   - écrit `.cache/parcours/<id>.wiki` (source brute, hors dépôt) ;
 *   - écrit `.cache/parcours/<id>.txt` (texte plein, pour le validateur) ;
 *   - écrit `.cache/parcours/<id>.source.md` (extrait compact intro + infobox +
 *     sections utiles, pour la curation).
 *
 * Le cache évite de marteler l'API : une seule passe réseau, puis les
 * itérations de curation se font hors ligne.
 *
 * Usage :
 *   node scripts/fetch-quiz-sources.mjs content/parcours/france.json [--force]
 */
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fetchPage, resolveTitle } from './build-quiz.mjs';

const RATE_MS = 2400;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const contentPath = process.argv[2] ?? 'content/parcours/france.json';
const force = process.argv.includes('--force');
const rebuild = process.argv.includes('--rebuild');
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > 0 ? new Set(process.argv[onlyArg + 1].split(',')) : null;

const cacheDir = path.join('.cache', 'parcours');
await mkdir(cacheDir, { recursive: true });

const exists = async (file) => {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
};

const SIMPLE_TEMPLATES = /^(?:nb|nombre|nobr|nowrap|unité|unite|lang|langue|lien|lien fr|fr|date-|date|s-|-m|siècle|siecle|number|formatnum|small|petit|gros|big|m|math|noble|noble-|souverain-|souverain2|ier|en|n|,|;)$/iu;

/**
 * Déplie les modèles de mise en forme qui portent du sens (dates, nombres,
 * unités, langues) avant que les modèles inconnus ne soient supprimés.
 * Sans cela, `{{nb|570000 ans}}` disparaît et la phrase perd son fait.
 */
function expandSimpleTemplates(wikitext) {
  let out = wikitext;
  for (let pass = 0; pass < 4; pass += 1) {
    out = out.replace(/\{\{\s*([^{}|:]+)\s*:\s*([^{}]*)\}\}/gu, (match, name, value) => {
      if (!/formatnum/iu.test(name)) return match;
      return ` ${value.replace(/[^\d.,-]/gu, '')} `;
    });
    out = out.replace(/\{\{\s*([^{}|]+)\s*\|([^{}]*)\}\}/gu, (match, name, body) => {
      if (!SIMPLE_TEMPLATES.test(name.trim())) return match;
      const key = name.trim().toLowerCase();
      const named = {};
      const positional = [];
      for (const part of body.split('|').map((entry) => entry.trim()).filter(Boolean)) {
        const eq = part.indexOf('=');
        if (eq > 0) named[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
        else positional.push(part);
      }
      if (key.startsWith('date-')) {
        const raw = positional[0] ?? named['1'] ?? '';
        const year = Number.parseInt(raw, 10);
        if (!Number.isFinite(year)) return ' ';
        return year < 0 ? `${String(-year)} av. J.-C.` : String(year);
      }
      if (key === 'date') {
        const namedDate = [named['jour'], named['mois'], named['annee'] ?? named['année']]
          .filter(Boolean).join(' ');
        if (namedDate) return namedDate;
      }
      if (key === 's-' || key === 'siècle' || key === 'siecle') {
        const century = positional[0] ?? named['1'] ?? '';
        return century ? `${century}e siècle` : ' ';
      }
      if (key === '-m') {
        const [num, suffix] = positional;
        return `${num ?? ''}${suffix ?? ''} millénaire av. J.-C.`;
      }
      if (key === 'noble' || key === 'noble-' || key === 'souverain-' || key === 'souverain2') {
        return (positional[0] ?? '').replace(/\s*\([^)]*\)\s*$/u, '');
      }
      if (key === 'ier') return 'Ier';
      if (key === ',') return ', ';
      if (key === ';') return ' ; ';
      if (key === 'lang' || key === 'langue') return positional.at(-1) ?? named['texte'] ?? ' ';
      if (key === 'lien' || key === 'lien fr') return positional[0] ?? named['texte'] ?? named['nom'] ?? ' ';
      if (positional.length > 0) return positional.join(' ');
      return named['texte'] ?? named['nom'] ?? ' ';
    });
  }
  return out;
}

/** Texte lisible approximatif depuis le wikitext. */
function plain(wikitext) {
  let text = expandSimpleTemplates(wikitext);
  // Les tableaux sont du bruit pour une phrase : on les retire en bloc.
  text = text.replace(/\{\|[\s\S]*?\|\}/gu, ' ');
  for (let i = 0; i < 5; i += 1) text = text.replace(/\{\{[^{}]*\}\}/gu, ' ');
  text = text
    // Une référence complète tient sur une ligne ; borner la recherche évite
    // qu'une balise `<ref>` non fermée n'avale tout le chapitre suivant.
    .replace(/<ref[^>]*>[^\n]*?<\/ref>/gu, ' ')
    .replace(/<ref[^>]*\/>/gu, ' ')
    .replace(/<ref[^>]*>/gu, ' ')
    .replace(/<\/ref>/gu, ' ')
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/\[\[(?:Fichier|Image|File|Catégorie):[^\]]*\]\]/gu, ' ')
    .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/gu, '$1')
    .replace(/\[\[([^\]]+)\]\]/gu, '$1')
    .replace(/\[\[|\]\]/gu, ' ')
    .replace(/'''|''/gu, '')
    .replace(/^\s*={2,}.*$/gmu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;|&#160;/gu, ' ')
    .replace(/&amp;/gu, '&')
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/\[\s*modifier[^\]]*\]/giu, ' ')
    .replace(/\s+([.,])/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
  return text;
}

const SENTENCE_SPLIT = /(?<=[.!?])\s+(?=[A-ZÉÈÀÂÎÔÛÇ0-9«"(])/u;

/** Protège les abréviations avant de découper en phrases. */
function splitSentences(text) {
  const protectedText = text
    .replace(/\bav\.\s+J\.-C\./giu, 'av.~J.-C.')
    .replace(/\bapr\.\s+J\.-C\./giu, 'apr.~J.-C.')
    .replace(/\b(env|av|apr|p|pp|etc|ex|cf|fig|chap|n°|réf)\.\s+/giu, '$1.~');
  return protectedText
    .split(SENTENCE_SPLIT)
    .map((sentence) => sentence.replace(/~/gu, ' ').trim());
}

function sentences(text) {
  return splitSentences(text)
    .filter((sentence) => sentence.length >= 40 && sentence.length <= 420)
    // Une phrase commence par une majuscule, un chiffre ou un guillemet.
    // Les fragments de légende (`.|alt=`, `vignette|`) et les restes de
    // parenthèse sont écartés : ils ne prouvent rien.
    .filter((sentence) => /^[A-ZÉÈÀÂÎÔÛÇ0-9«"]/u.test(sentence))
    .filter((sentence) => !/\|alt=|\|vignette/iu.test(sentence));
}

/** Découpe le wikitext en sections (le lead est la section sans titre). */
function sectionize(wikitext) {
  const lines = wikitext.split('\n');
  const sections = [];
  let current = { title: null, level: 0, lines: [] };
  for (const line of lines) {
    const match = /^(={2,6})\s*(.*?)\s*\1\s*$/u.exec(line);
    if (match) {
      if (current.lines.length > 0) sections.push(current);
      current = { title: match[2], level: match[1].length, lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.length > 0) sections.push(current);
  return sections;
}

const NOISE_SECTION = /(références?|bibliographie|ouvrages?|voir aussi|notes? et références|annexes?|liens? externes?|sources?|articles? connexes?|filmographie|discographie|distinctions)/iu;

/** Champs d'infobox utiles, dérivés de la première infobox rencontrée. */
function infoboxFields(wikitext) {
  const start = wikitext.search(/\{\{\s*(?:Infobox|Boîte|Infobox [A-ZÉ])/iu);
  if (start < 0) return [];
  let depth = 0;
  let end = start;
  for (let i = start; i < wikitext.length - 1; i += 1) {
    if (wikitext[i] === '{' && wikitext[i + 1] === '{') { depth += 1; i += 1; continue; }
    if (wikitext[i] === '}' && wikitext[i + 1] === '}') {
      depth -= 1;
      i += 1;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  const block = wikitext.slice(start, end);
  const fields = [];
  for (const line of block.split('\n')) {
    const match = /^\s*\|\s*([^=|\n]+?)\s*=\s*(.+)$/u.exec(line);
    if (!match?.[1] || !match?.[2]) continue;
    const key = match[1].trim();
    if (/^(nom|name|image|logo|blason|drapeau|carte|position|latitude|longitude|géolocalisation|taille image|upright|wikidata|site web)$/iu.test(key)) continue;
    const value = plain(match[2]).slice(0, 160);
    if (value.length < 1) continue;
    fields.push([key, value]);
    if (fields.length >= 40) break;
  }
  return fields;
}

/** Extrait compact : ce qu'un curateur doit voir, sans le bruit. */
function compactSource(block, page) {
  const wikitext = page.wikitext;
  const out = [];
  out.push(`# ${page.title}`);
  out.push('');
  out.push(`- objectif : ${block.objective ?? ''}`);
  if (block.focus?.year !== undefined) out.push(`- année d'ancrage : ${String(block.focus.year)}`);
  if (block.focus?.place) out.push(`- lieu d'ancrage : ${block.focus.place.join(', ')}`);
  out.push('');

  const fields = infoboxFields(wikitext);
  if (fields.length > 0) {
    out.push('## Infobox');
    out.push('');
    for (const [key, value] of fields) out.push(`- ${key} : ${value}`);
    out.push('');
  }

  const sections = sectionize(wikitext);
  let leadDone = false;
  for (const section of sections) {
    if (section.title && NOISE_SECTION.test(section.title)) continue;
    const body = plain(section.lines.join('\n'));
    const list = sentences(body);
    if (list.length === 0) continue;
    if (!section.title) {
      out.push('## Introduction');
      out.push('');
      for (const sentence of list.slice(0, 18)) out.push(sentence);
      out.push('');
      leadDone = true;
      continue;
    }
    if (section.level > 3) continue;
    out.push(`## Section : ${section.title}`);
    out.push('');
    for (const sentence of list.slice(0, 5)) out.push(sentence);
    out.push('');
  }
  if (!leadDone && out.length < 8) {
    for (const sentence of sentences(plain(wikitext)).slice(0, 18)) out.push(sentence);
  }
  return out.join('\n').trim();
}

const parcours = JSON.parse(await readFile(contentPath, 'utf8'));
const blocks = parcours.modules.flatMap((module) => module
  .chapters.flatMap((chapter) => chapter.axes.flatMap((axis) => axis.blocks)));

const todo = blocks.filter((block) => !only || only.has(block.id));
console.log(`${String(blocks.length)} blocs, ${String(todo.length)} à traiter`);

const failures = [];
let done = 0;
for (const block of todo) {
  const wikiPath = path.join(cacheDir, `${block.id}.wiki`);
  const txtPath = path.join(cacheDir, `${block.id}.txt`);
  const sourcePath = path.join(cacheDir, `${block.id}.source.md`);

  if (rebuild) {
    if (!await exists(wikiPath)) {
      failures.push({ id: block.id, reason: 'wikitext absent' });
      continue;
    }
    const previous = await readFile(sourcePath, 'utf8').catch(() => '');
    const title = /^# (.+)$/mu.exec(previous)?.[1] ?? block.title;
    const wikitext = await readFile(wikiPath, 'utf8');
    const rebuilt = { title, wikitext, text: plain(wikitext) };
    await writeFile(txtPath, rebuilt.text);
    await writeFile(sourcePath, `${compactSource(block, rebuilt)}\n`);
    block.title = title;
    block.lang = 'fr';
    done += 1;
    continue;
  }

  let page = null;
  if (!force && await exists(wikiPath) && await exists(txtPath)) {
    page = {
      title: block.title,
      wikitext: await readFile(wikiPath, 'utf8'),
      text: await readFile(txtPath, 'utf8'),
    };
  } else {
    try {
      let resolved = block.title;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        resolved = await resolveTitle('fr', block.title);
        if (resolved) break;
        await sleep(RATE_MS * attempt);
      }
      await sleep(RATE_MS);
      if (!resolved) throw new Error('titre introuvable');
      const fetched = await fetchPage('fr', resolved);
      await sleep(RATE_MS);
      if (!fetched) throw new Error('page vide');
      page = { title: fetched.title, wikitext: fetched.wikitext, text: plain(fetched.wikitext) };
      block.title = fetched.title;
      block.lang = 'fr';
      await writeFile(wikiPath, page.wikitext);
      await writeFile(txtPath, page.text);
    } catch (error) {
      failures.push({ id: block.id, reason: error instanceof Error ? error.message : String(error) });
      console.log(`  ! ${block.id} : ${failures.at(-1)?.reason}`);
      continue;
    }
  }

  const compact = compactSource(block, page);
  await writeFile(sourcePath, `${compact}\n`);
  done += 1;
  process.stdout.write(`. ${block.id} (${String(compact.length)} o)\n`);
}

await writeFile(contentPath, `${JSON.stringify(parcours, null, 2)}\n`);
console.log(`\nsources prêtes : ${String(done)} · échecs : ${String(failures.length)}`);
for (const failure of failures) console.log(`  - ${failure.id} : ${failure.reason}`);
