#!/usr/bin/env node
/**
 * Vérifie **toutes** les cibles Wikipédia de l'application.
 *
 * Chaque figure, film et livre pointe une page ; une page d'homonymie ou une
 * page vide ne sert à rien au lecteur. Ce script interroge l'API par lots,
 * écrit un index versionnable (`content/wiki-targets.json`) et un rapport.
 *
 * Usage : node scripts/check-wiki-targets.mjs [--limit N]
 */
import { readFile, writeFile, readdir, access, mkdir } from 'node:fs/promises';
import path from 'node:path';

const UA = 'Vectemporel-wiki-targets/1.0 (https://github.com/Tasour/vectemporel)';
const SLUGS = ['france', 'cambodge', 'laos', 'vietnam', 'thailande'];
const CACHE = path.join('.cache', 'wiki-targets.json');
const OUT = path.join('content', 'wiki-targets.json');
const exists = (file) => access(file).then(() => true, () => false);

/** Toutes les cibles, dédoublonnées par langue + titre. */
const targets = new Map();
const add = (wiki, origin) => {
  if (!wiki?.title || !wiki?.lang) return;
  const key = `${wiki.lang}:${wiki.title}`;
  const entry = targets.get(key) ?? { lang: wiki.lang, title: wiki.title, origins: [] };
  if (!entry.origins.includes(origin)) entry.origins.push(origin);
  targets.set(key, entry);
};

for (const slug of SLUGS) {
  const figuresPath = path.join('public', 'parcours', slug, 'figures.json');
  if (await exists(figuresPath)) {
    const data = JSON.parse(await readFile(figuresPath, 'utf8'));
    for (const figure of data.figures ?? []) add(figure.wiki, `${slug}:figure:${figure.name}`);
  }
  const furtherDir = path.join('public', 'parcours', slug, 'further');
  if (await exists(furtherDir)) {
    for (const file of (await readdir(furtherDir)).filter((name) => name.endsWith('.json'))) {
      const data = JSON.parse(await readFile(path.join(furtherDir, file), 'utf8'));
      for (const work of [...(data.films ?? []), ...(data.livres ?? [])]) add(work.wiki, `${slug}:${file.replace(/\.json$/u, '')}:${work.titre}`);
    }
  }
}

const list = [...targets.values()].sort((a, b) => a.lang.localeCompare(b.lang) || a.title.localeCompare(b.title));
console.log(`${String(list.length)} cibles distinctes`);

/** Interroge l'API : existence, homonymie, taille de la page. */
async function lookup(lang, titles) {
  const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
  for (const [key, value] of Object.entries({
    action: 'query', format: 'json', formatversion: '2', redirects: '1',
    prop: 'info|pageprops|categories', cllimit: '30', titles: titles.join('|'),
  })) url.searchParams.set(key, value);
  const response = await fetch(url, { headers: { 'user-agent': UA } });
  if (!response.ok) throw new Error(`${lang} ${String(response.status)}`);
  const data = await response.json();
  const byTitle = new Map();
  for (const page of data.query?.pages ?? []) {
    byTitle.set(page.title, page);
  }
  return byTitle;
}

const results = [];
const byLang = new Map();
for (const target of list) {
  const bucket = byLang.get(target.lang) ?? [];
  bucket.push(target);
  byLang.set(target.lang, bucket);
}

for (const [lang, bucket] of byLang) {
  for (let index = 0; index < bucket.length; index += 40) {
    const slice = bucket.slice(index, index + 40);
    const pages = await lookup(lang, slice.map((entry) => entry.title)).catch(() => new Map());
    for (const entry of slice) {
      const page = [...pages.values()].find((candidate) =>
        candidate.title === entry.title
        || candidate.redirects?.some((redirect) => redirect.title === entry.title)
        || candidate.normalized === entry.title);
      const missing = !page || page.missing !== undefined;
      const categories = (page?.categories ?? []).map((category) => category.title);
      const disambiguation = categories.some((title) => /homonymie/iu.test(title));
      results.push({
        lang: entry.lang,
        title: page?.title ?? entry.title,
        requested: entry.title,
        origins: entry.origins,
        status: missing ? 'absent' : disambiguation ? 'homonymie' : 'ok',
        bytes: page?.length ?? 0,
      });
    }
  }
}

const problems = results.filter((result) => result.status !== 'ok');
const thin = results.filter((result) => result.status === 'ok' && result.bytes < 2000);

await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify({ generatedAt: new Date().toISOString().slice(0, 10), total: results.length, results }, null, 1)}\n`);
await writeFile(CACHE, JSON.stringify(results, null, 1));

const lines = [
  '# Cibles Wikipédia — vérification complète',
  '',
  `Généré le ${new Date().toISOString().slice(0, 10)} par \`node scripts/check-wiki-targets.mjs\`.`,
  `${String(results.length)} cibles distinctes : ${String(results.length - problems.length)} valides, ${String(problems.length)} à corriger, ${String(thin.length)} très courtes.`,
  '',
];
if (problems.length > 0) {
  lines.push('## À corriger', '', '| État | Langue | Demandé | Obtenu | Origines |', '|---|---|---|---|---|');
  for (const problem of problems) {
    lines.push(`| ${problem.status} | ${problem.lang} | ${problem.requested} | ${problem.title} | ${problem.origins.slice(0, 3).join(', ')} |`);
  }
  lines.push('');
}
if (thin.length > 0) {
  lines.push('## Pages très courtes (< 2 Ko)', '', '| Langue | Page | Octets |', '|---|---|---|');
  for (const item of thin) lines.push(`| ${item.lang} | ${item.title} | ${String(item.bytes)} |`);
  lines.push('');
}
await writeFile(path.join('docs', 'WIKI-TARGETS.md'), `${lines.join('\n')}\n`);

console.log(`${String(results.length - problems.length)}/${String(results.length)} valides · ${String(problems.length)} à corriger · ${String(thin.length)} courtes`);
if (problems.length > 0) {
  for (const problem of problems.slice(0, 10)) console.log(`  ${problem.status} ${problem.lang}:${problem.requested} → ${problem.title}`);
}
