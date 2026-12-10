#!/usr/bin/env node
/**
 * Rattache chaque figure à sa page Wikipédia.
 *
 * Une carte de personne doit ouvrir **la personne**, pas son bloc ni une
 * recherche. Ce script résout chaque nom sur fr.wikipedia, vérifie qu'il s'agit
 * bien d'un être humain (catégorie de naissance) et écrit `wiki: {lang, title}`.
 * Sans résolution, la carte reste sans lien : mieux vaut aucun lien qu'un
 * mauvais.
 *
 * Usage : node scripts/enrich-figures.mjs [slug...]
 */
import { readFile, writeFile, readdir, access, mkdir } from 'node:fs/promises';
import path from 'node:path';

const UA = 'Vectemporel-figures/1.0 (https://github.com/Tasour/vectemporel)';
const cacheDir = path.join('.cache', 'wiki-links');
const exists = (file) => access(file).then(() => true, () => false);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function api(host, params) {
  const url = new URL(`https://${host}/w/api.php`);
  for (const [key, value] of Object.entries({ format: 'json', formatversion: '2', ...params })) url.searchParams.set(key, value);
  const response = await fetch(url, { headers: { 'user-agent': UA } });
  if (!response.ok) throw new Error(`${host} ${String(response.status)}`);
  return response.json();
}

/** Résolution avec cache : nom -> page réelle ou null. */
async function resolve(name) {
  const key = name.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 90);
  const file = path.join(cacheDir, `${key}.json`);
  if (await exists(file)) return JSON.parse(await readFile(file, 'utf8')).value;

  let value = null;
  for (const lang of ['fr', 'en']) {
    try {
      const search = await api(`${lang}.wikipedia.org`, {
        action: 'query', list: 'search', srnamespace: '0', srsearch: name, srlimit: '1',
      });
      const title = search.query?.search?.[0]?.title;
      if (!title) continue;
      const info = await api(`${lang}.wikipedia.org`, {
        action: 'query', titles: title, prop: 'categories|pageprops', redirects: '1', cllimit: '60',
      });
      const page = Object.values(info.query?.pages ?? {})[0];
      if (!page || page.missing) continue;
      const categories = (page.categories ?? []).map((category) => category.title);
      const person = categories.some((title) => /Catégorie:Naissance (en|au|vers|dans|à)/u.test(title))
        || categories.some((title) => /Category:\d{3,4} births/u.test(title));
      if (person) { value = { lang, title: page.title ?? title }; break; }
    } catch {
      // Une langue en échec ne doit pas bloquer l'autre.
    }
    await sleep(120);
  }

  await mkdir(cacheDir, { recursive: true });
  await writeFile(file, JSON.stringify({ at: new Date().toISOString(), value }));
  return value;
}

const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const slugs = wanted.length
  ? wanted
  : (await readdir(path.join('content', 'parcours')))
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace(/\.json$/u, ''));

for (const slug of slugs) {
  const file = path.join('public', 'parcours', slug, 'figures.json');
  if (!await exists(file)) continue;
  const data = JSON.parse(await readFile(file, 'utf8'));
  let linked = 0;
  const figures = [];
  for (const figure of data.figures ?? []) {
    const wiki = figure.wiki ?? await resolve(figure.name);
    if (wiki) linked += 1;
    figures.push({ ...figure, ...(wiki ? { wiki } : {}) });
  }
  await writeFile(file, JSON.stringify({ count: figures.length, figures }));
  console.log(`${slug.padEnd(12)} ${String(linked)}/${String(figures.length)} figures reliées à leur page`);
}
