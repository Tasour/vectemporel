#!/usr/bin/env node
/**
 * Rattache chaque figure à **la bonne** page Wikipédia.
 *
 * Une recherche textuelle renvoie des homonymes (« Thierry » → Thierry
 * Lhermitte). On passe donc par Wikidata : on cherche l'entité, on ne garde que
 * les êtres humains (P31 = Q5), et on prend celui qui a le plus de liens
 * interlangues — c'est la meilleure mesure de notoriété disponible.
 *
 * Repli pour les collectifs (peuples, dynasties, sites) : recherche textuelle,
 * titre exact exigé, page d'homonymie écartée.
 *
 * Usage : node scripts/enrich-figures.mjs [slug...] [--force]
 */
import { readFile, writeFile, readdir, access, mkdir } from 'node:fs/promises';
import path from 'node:path';

const UA = 'Vectemporel-figures/3.0 (https://github.com/Tasour/vectemporel)';
const cacheDir = path.join('.cache', 'wiki-links');
const force = process.argv.includes('--force');
const exists = (file) => access(file).then(() => true, () => false);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function api(host, params) {
  const url = new URL(`https://${host}/w/api.php`);
  for (const [key, value] of Object.entries({ format: 'json', formatversion: '2', ...params })) url.searchParams.set(key, value);
  const response = await fetch(url, { headers: { 'user-agent': UA } });
  if (!response.ok) throw new Error(`${host} ${String(response.status)}`);
  return response.json();
}

const norm = (value) => value.normalize('NFC').replace(/[’']/gu, "'").replace(/\s+/gu, ' ').trim().toLowerCase();

/** Le meilleur être humain pour un nom, via Wikidata (notoriété = sitelinks). */
async function bestHuman(name) {
  const search = await api('www.wikidata.org', {
    action: 'wbsearchentities', search: name, language: 'fr', uselang: 'fr', type: 'item', limit: '10',
  });
  const ids = (search.search ?? []).map((result) => result.id);
  if (ids.length === 0) return null;

  const entities = await api('www.wikidata.org', {
    action: 'wbgetentities', ids: ids.join('|'), props: 'claims|sitelinks|labels', languages: 'fr|en',
  });

  let best = null;
  for (const entity of Object.values(entities.entities ?? {})) {
    const kinds = (entity.claims?.P31 ?? []).map((claim) => claim.mainsnak?.datavalue?.value?.id).filter(Boolean);
    if (!kinds.includes('Q5')) continue;
    const sitelinks = Object.keys(entity.sitelinks ?? {});
    const fr = entity.sitelinks?.frwiki?.title;
    const en = entity.sitelinks?.enwiki?.title;
    if (!fr && !en) continue;
    const candidate = {
      lang: fr ? 'fr' : 'en',
      title: fr ?? en,
      sitelinks: sitelinks.length,
      label: entity.labels?.fr?.value ?? entity.labels?.en?.value ?? '',
    };
    if (!best || candidate.sitelinks > best.sitelinks) best = candidate;
  }
  return best;
}

/** Repli : titre exact, page réelle, pas d'homonymie. */
async function exactPage(name) {
  for (const lang of ['fr', 'en']) {
    const search = await api(`${lang}.wikipedia.org`, {
      action: 'query', list: 'search', srnamespace: '0', srsearch: name, srlimit: '5',
    });
    const titles = (search.query?.search ?? []).map((result) => result.title);
    const exact = titles.find((title) => norm(title) === norm(name))
      ?? titles.find((title) => norm(title).startsWith(`${norm(name)} (`));
    if (!exact) continue;
    const info = await api(`${lang}.wikipedia.org`, {
      action: 'query', titles: exact, prop: 'info|categories', cllimit: '50', redirects: '1',
    });
    const page = Object.values(info.query?.pages ?? {})[0];
    if (!page || page.missing !== undefined) continue;
    const categories = (page.categories ?? []).map((category) => category.title);
    if (categories.some((value) => /homonymie/iu.test(value))) continue;
    return { lang, title: page.title, sitelinks: 0 };
  }
  return null;
}

/** Vérifie qu'une page existe réellement (les sitelinks peuvent être périmés). */
async function pageExists(lang, title) {
  try {
    const info = await api(`${lang}.wikipedia.org`, { action: 'query', titles: title, prop: 'info', redirects: '1' });
    const page = Object.values(info.query?.pages ?? {})[0];
    return Boolean(page) && page.missing === undefined;
  } catch {
    return false;
  }
}

async function resolve(name) {
  const key = name.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 90);
  const file = path.join(cacheDir, `${key}.json`);
  if (!force && await exists(file)) {
    const cached = JSON.parse(await readFile(file, 'utf8'));
    if (cached.version === 4) return cached.value;
  }

  let best = null;
  try {
    best = await bestHuman(name);
  } catch {
    best = null;
  }
  if (!best) {
    try {
      best = await exactPage(name);
    } catch {
      best = null;
    }
  }

  // Un nom d'un seul mot est ambigu par construction (« Thierry » → Thierry
  // Henry) : mieux vaut aucun lien, avec le repli « Voir le bloc », qu'une
  // mauvaise personne. Le registre des noms à compléter le signale.
  // Un nom d'un seul mot n'est accepté que si l'entité porte exactement ce nom
  // (Vercingétorix, Charlemagne) : sinon « Thierry » désignerait Thierry Henry.
  const single = name.trim().split(/\s+/u).length === 1;
  // Le nom seul est accepté si l'entité le porte tel quel, ou s'il s'agit du
  // même nom suivi d'un numéro de règne (« Clovis » → « Clovis Ier »).
  const label = best ? norm(best.label || best.title || '') : '';
  const title = best ? norm(best.title ?? '') : '';
  const regnal = best
    ? new RegExp(`^${norm(name).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')} (ier|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$`, 'u').test(title)
    : false;
  const canonical = best ? label === norm(name) || title === norm(name) || regnal : false;
  let value = best && (!single || canonical) ? { lang: best.lang, title: best.title } : null;
  if (value && !await pageExists(value.lang, value.title)) value = null;
  await mkdir(cacheDir, { recursive: true });
  await writeFile(file, JSON.stringify({ at: new Date().toISOString(), version: 4, value, best, single }));
  await sleep(60);
  return value;
}

/** Retire les liens dont la page n'existe pas, d'après l'index vérifié. */
async function prune() {
  const indexPath = path.join('content', 'wiki-targets.json');
  if (!await exists(indexPath)) {
    console.error('index absent : lancer scripts/check-wiki-targets.mjs');
    return;
  }
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  // Une page de moins de 600 octets est une page de nom de famille ou une
  // ébauche : elle n'apprend rien au lecteur.
  const broken = new Set(index.results
    .filter((entry) => entry.status !== 'ok' || entry.bytes < 600)
    .map((entry) => `${entry.lang}:${entry.title}`));
  if (broken.size === 0) {
    console.log('aucun lien mort à retirer');
    return;
  }
  for (const slug of slugs) {
    const file = path.join('public', 'parcours', slug, 'figures.json');
    if (!await exists(file)) continue;
    const data = JSON.parse(await readFile(file, 'utf8'));
    let removed = 0;
    const figures = (data.figures ?? []).map((figure) => {
      if (figure.wiki && broken.has(`${figure.wiki.lang}:${figure.wiki.title}`)) {
        removed += 1;
        return { ...figure, wiki: null };
      }
      return figure;
    });
    if (removed > 0) {
      await writeFile(file, JSON.stringify({ count: figures.length, figures }));
      console.log(`${slug.padEnd(12)} ${String(removed)} lien(s) mort(s) retiré(s)`);
    }
  }
}

const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const slugs = wanted.length
  ? wanted
  : (await readdir(path.join('content', 'parcours')))
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace(/\.json$/u, ''));

const toFix = [];
if (process.argv.includes('--prune')) {
  await prune();
  process.exit(0);
}

for (const slug of slugs) {
  const file = path.join('public', 'parcours', slug, 'figures.json');
  if (!await exists(file)) continue;
  const data = JSON.parse(await readFile(file, 'utf8'));
  let linked = 0;
  const figures = [];
  for (const figure of data.figures ?? []) {
    const wiki = await resolve(figure.name);
    if (wiki) linked += 1;
    figures.push({ ...figure, wiki });
    if (!wiki) toFix.push(`${slug} · ${figure.name} · ${figure.moduleTitle ?? figure.moduleId}`);
  }
  await writeFile(file, JSON.stringify({ count: figures.length, figures }));
  console.log(`${slug.padEnd(12)} ${String(linked)}/${String(figures.length)} figures reliées`);
}

if (toFix.length > 0) {
  const lines = [
    '# Figures sans page Wikipédia',
    '',
    'Ces noms ne se résolvent pas (nom trop court, ambigu, ou absent de Wikipédia).',
    'Compléter le nom dans la curation (`figure` de la question) suffit : relancer',
    '`node scripts/enrich-figures.mjs <slug> --force` les rattachera.',
    '',
    ...toFix.map((line) => `- ${line}`),
    '',
  ];
  await writeFile(path.join('docs', 'FIGURES-TO-FIX.md'), lines.join('\n'));
  console.log(`\n${String(toFix.length)} figure(s) sans lien → docs/FIGURES-TO-FIX.md`);
}
