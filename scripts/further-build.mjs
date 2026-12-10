#!/usr/bin/env node
/**
 * « Pour aller plus loin » : films, séries et livres d'un module.
 *
 * Rien n'est inventé : les œuvres viennent de sources ouvertes (catégories et
 * articles de synthèse de Wikipédia, Wikidata, Open Library, AlloCiné), et
 * chaque valeur porte la source qui la porte. Une note absente vaut « non
 * mesuré » et sort du calcul au lieu d'être remplacée par zéro.
 *
 * Score = moyenne des seules composantes mesurées :
 *   pertinence (recouvrement œuvre / période, calculé)
 *   notoriété  (nombre de Wikipédias pour un film, d'éditions pour un livre)
 *   public     (note spectateurs AlloCiné, /5)
 *   note       (note Open Library, /5)
 *
 * Usage :
 *   node scripts/further-build.mjs france
 *   node scripts/further-build.mjs france --only prehistoire-et-protohistoire
 */
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';

const UA = 'Vectemporel-further/1.0 (https://github.com/Tasour/vectemporel)';
const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const slug = process.argv[2];
if (!slug) {
  console.error('usage : node scripts/further-build.mjs <slug> [--only id]');
  process.exit(1);
}
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > 0 ? process.argv[onlyArg + 1] : null;

const cacheRoot = path.join('.cache', 'further', slug);
const outRoot = path.join('public', 'parcours', slug, 'further');
const exists = (file) => access(file).then(() => true, () => false);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Un cache ancien peut contenir un objet au lieu de paires : on tolère. */
function asPairs(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.entries(value);
  return [];
}

async function cached(key, produce) {
  const file = path.join(cacheRoot, `${key}.json`);
  if (await exists(file)) return JSON.parse(await readFile(file, 'utf8')).value;
  const value = await produce();
  await mkdir(cacheRoot, { recursive: true });
  await writeFile(file, JSON.stringify({ at: new Date().toISOString(), value }));
  await sleep(150);
  return value;
}

async function api(host, params) {
  const url = new URL(`https://${host}/w/api.php`);
  for (const [key, value] of Object.entries({ format: 'json', formatversion: '2', ...params })) url.searchParams.set(key, value);
  const response = await fetch(url, { headers: { 'user-agent': UA } });
  if (!response.ok) throw new Error(`${host} ${String(response.status)}`);
  return response.json();
}

/** Œuvres candidates : catégories « Film sur X » + articles de synthèse. */
async function candidates(module) {
  const found = new Map();

  // Liste curée (choisie à la main) : elle fait foi. La découverte automatique
  // sert seulement de filet quand le module n'a pas encore sa sélection.
  const seedFile = path.join('content', 'parcours', slug, 'further', `${module.id}.json`);
  if (await exists(seedFile)) {
    const seed = JSON.parse(await readFile(seedFile, 'utf8'));
    for (const film of seed.films ?? []) {
      // Un titre curé n'est pas forcément le titre exact de l'article :
      // on le résout, et on garde le titre demandé comme étiquette lisible.
      const variants = [
        film.titre,
        film.titre.replace(/\s*\([^)]*\)$/u, ''),
        `${film.titre.replace(/\s*\([^)]*\)$/u, '')} film`,
        `${film.titre.replace(/\s*\([^)]*\)$/u, '')} série`,
      ];
      let resolved = null;
      for (const variant of variants) {
        const search = await api('fr.wikipedia.org', {
          action: 'query', list: 'search', srnamespace: '0', srsearch: variant, srlimit: '1',
        });
        const hit = search.query?.search?.[0]?.title;
        if (hit) { resolved = hit; break; }
      }
      // Le titre curé peut désigner le roman ou le personnage : on tente la
      // variante « (film) » avant d'abandonner.
      if (resolved) {
        const check = await api('www.wikidata.org', {
          action: 'wbgetentities', sites: 'frwiki', titles: resolved, props: 'claims',
        });
        const entity = Object.values(check.entities ?? {})[0];
        const kinds = (entity?.claims?.P31 ?? []).map((claim) => claim.mainsnak?.datavalue?.value?.id).filter(Boolean);
        if (!kinds.some((kind) => FILM.has(kind))) {
          const base = film.titre.replace(/\s*\([^)]*\)$/u, '');
          const retry = await api('fr.wikipedia.org', {
            action: 'query', list: 'search', srnamespace: '0', srsearch: `${base} (film)`, srlimit: '1',
          });
          const alternative = retry.query?.search?.[0]?.title;
          if (alternative) resolved = alternative;
        }
        found.set(resolved, film.titre);
      }
    }
    return [...found.entries()];
  }

  const cats = await api('fr.wikipedia.org', {
    action: 'query', list: 'search', srnamespace: '14', srsearch: `${module.title} film`, srlimit: '5',
  });
  for (const item of cats.query?.search ?? []) {
    const cat = item.title.replace(/^Catégorie:?/u, '');
    if (/personnalité|naissance|décès|modèle/iu.test(cat)) continue;
    const members = await api('fr.wikipedia.org', {
      action: 'query', list: 'categorymembers', cmtitle: `Catégorie:${cat}`,
      cmlimit: '100', cmtype: 'page', cmnamespace: '0',
    });
    for (const member of members.query?.categorymembers ?? []) found.set(member.title, `Catégorie:${cat}`);
    if (found.size > 140) break;
  }
  const articles = await api('fr.wikipedia.org', {
    action: 'query', list: 'search', srnamespace: '0', srsearch: `${module.title} au cinéma`, srlimit: '3',
  });
  for (const item of articles.query?.search ?? []) found.set(item.title, `Article de synthèse : ${item.title}`);
  return [...found.entries()];
}

const FILM = new Set(['Q11424', 'Q5398426', 'Q506240', 'Q24856', 'Q93204', 'Q202866', 'Q30277504', 'Q17123180']);

async function enrich(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 40) {
    const data = await api('www.wikidata.org', {
      action: 'wbgetentities', sites: 'frwiki', titles: titles.slice(i, i + 40).join('|'),
      props: 'claims|sitelinks|labels', languages: 'fr|en',
    });
    for (const entity of Object.values(data.entities ?? {})) {
      if (entity.missing !== undefined || !entity.id) continue;
      const claim = (prop) => (entity.claims?.[prop] ?? []).map((c) => c.mainsnak?.datavalue?.value).filter(Boolean);
      const year = (prop) => {
        const time = claim(prop)[0]?.time;
        const match = time ? /^[+-](\d{4})/u.exec(time) : null;
        return match ? Number(match[1]) : null;
      };
      out.set(entity.sitelinks?.frwiki?.title ?? entity.id, {
        id: entity.id,
        annee: year('P577'),
        realisateur: claim('P57').map((v) => v.id),
        pays: claim('P495').map((v) => v.id),
        kind: claim('P31').map((v) => v.id),
        allocine: claim('P1265')[0] ?? null,
        setIn: claim('P2408').map((v) => v.id),
        imdb: claim('P345')[0] ?? null,
        sitelinks: Object.keys(entity.sitelinks ?? {}).length,
      });
    }
  }
  return out;
}

async function labels(ids) {
  const out = new Map();
  const unique = [...new Set(ids)].filter(Boolean);
  for (let i = 0; i < unique.length; i += 40) {
    const data = await api('www.wikidata.org', { action: 'wbgetentities', ids: unique.slice(i, i + 40).join('|'), props: 'labels', languages: 'fr|en' });
    for (const [id, entity] of Object.entries(data.entities ?? {})) out.set(id, entity.labels?.fr?.value ?? entity.labels?.en?.value ?? id);
  }
  return out;
}

/** Note spectateurs AlloCiné : site de notation public, page publique. */
async function allocineRating(id) {
  if (!id) return null;
  const response = await fetch(`https://www.allocine.fr/film/fichefilm_gen_cfilm=${String(id)}.html`, {
    headers: { 'user-agent': BROWSER_UA, 'accept-language': 'fr' },
  });
  if (!response.ok) return null;
  const html = await response.text();
  const value = /"ratingValue":\s*"?([\d.]+)"?/u.exec(html)?.[1];
  const count = /"ratingCount":\s*"?(\d+)"?/u.exec(html)?.[1];
  const title = /<title>([^<]+)</u.exec(html)?.[1]?.replace(/\s*-\s*Film.*$/u, '').trim() ?? null;
  if (!value) return null;
  return { note: Number(value), votes: count ? Number(count) : null, titre: title, url: `https://www.allocine.fr/film/fichefilm_gen_cfilm=${String(id)}.html` };
}

/** Verdict sourcé sur la véracité historique, extrait de Wikipédia. */
async function accuracy(title) {
  const data = await api('fr.wikipedia.org', { action: 'parse', page: title, prop: 'wikitext', formatversion: '2' });
  const text = data.parse?.wikitext ?? '';
  if (!text) return null;
  const sentences = text
    .split(/(?<=[.!?])\s+/u)
    .filter((s) => /(exactitude|anachronis|erreur historique|libert[ée]s? historiques?|fid[èe]lit[ée] historique|infid[èe]lit[ée])/iu.test(s))
    .map((s) => s.replace(/<ref[^>]*>.*?<\/ref>/gu, '').replace(/\{\{[^}]*\}\}/gu, '').replace(/\[\[([^|\]]*\|)?([^\]]*)\]\]/gu, '$2').replace(/'{2,}/gu, '').trim())
    .filter((s) => s.length > 40 && s.length < 420);
  if (sentences.length === 0) return null;
  return { citation: sentences[0], url: `https://fr.wikipedia.org/wiki/${encodeURIComponent(title)}` };
}

/** Bornes temporelles d'une période Wikidata (P580/P582/P585). */
async function periods(ids) {
  const out = new Map();
  const unique = [...new Set(ids)].filter(Boolean);
  for (let i = 0; i < unique.length; i += 40) {
    const data = await api('www.wikidata.org', {
      action: 'wbgetentities', ids: unique.slice(i, i + 40).join('|'), props: 'claims|labels', languages: 'fr|en',
    });
    for (const [id, entity] of Object.entries(data.entities ?? {})) {
      const year = (prop) => {
        const time = entity.claims?.[prop]?.[0]?.mainsnak?.datavalue?.value?.time;
        const match = time ? /^[+-](\d{4})/u.exec(time) : null;
        return match ? Number(match[1]) : null;
      };
      out.set(id, {
        label: entity.labels?.fr?.value ?? entity.labels?.en?.value ?? id,
        from: year('P580') ?? year('P585'),
        to: year('P582') ?? year('P585'),
      });
    }
  }
  return out;
}

/**
 * Recouvrement entre le sujet daté de l'œuvre (P2408 « situé à la période »)
 * et la période du module. Sans période déclarée, la pertinence n'est pas
 * mesurable : elle vaut null et ne pénalise pas l'œuvre.
 */
function relevance(setIn, span, from, to) {
  if (!setIn || setIn.length === 0) return null;
  let best = 0;
  let measured = false;
  for (const period of setIn) {
    if (!period || period.from === null) continue;
    measured = true;
    const start = period.from;
    const end = period.to ?? period.from;
    // On rapporte le recouvrement au plus étroit des deux intervalles : un
    // module de quatre ans face à « les années 1970 » est pleinement couvert.
    const overlap = Math.min(to, end) - Math.max(from, start);
    const width = Math.max(1, Math.min(Math.max(to - from, 1), Math.max(end - start, 1)));
    const ratio = overlap > 0 ? Math.min(1, overlap / width) : 0;
    best = Math.max(best, Math.round((ratio * 5) * 10) / 10);
  }
  return measured ? best : null;
}

/** Page Wikipédia d'une œuvre ou d'une personne, si elle existe. */
async function resolveWiki(query) {
  const cachedKey = `wiki-${query.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 80)}`;
  return cached(cachedKey, async () => {
    for (const lang of ['fr', 'en']) {
      const search = await api(`${lang}.wikipedia.org`, {
        action: 'query', list: 'search', srnamespace: '0', srsearch: query, srlimit: '1',
      });
      const title = search.query?.search?.[0]?.title;
      if (title) {
        const check = await api(`${lang}.wikipedia.org`, {
          action: 'query', titles: title, prop: 'pageprops', redirects: '1',
        });
        const page = Object.values(check.query?.pages ?? {})[0];
        if (page && !page.missing) return { lang, title: page.title ?? title };
      }
    }
    return null;
  });
}

/** Titre lisible : on retire les qualificatifs d'article (« (film, 1989) »). */
function cleanTitle(title) {
  return title
    .replace(/\s*\((?:film|série|mini-série|téléfilm|film d'animation)(?:,[^)]*)?\)$/iu, '')
    .replace(/\s*\(\d{4}\)$/u, '')
    .trim();
}

function average(parts) {
  const known = parts.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (known.length === 0) return null;
  return Math.round((known.reduce((a, b) => a + b, 0) / known.length) * 10) / 10;
}

/** Livres : Open Library, avec détection des traductions. */
async function books(module) {
  const seedFile = path.join('content', 'parcours', slug, 'further', `${module.id}.json`);
  const seed = (await exists(seedFile)) ? JSON.parse(await readFile(seedFile, 'utf8')) : { livres: [] };

  const docs = [];
  for (const book of seed.livres ?? []) {
    const url = new URL('https://openlibrary.org/search.json');
    url.searchParams.set('title', book.titre);
    if (book.auteur) url.searchParams.set('author', book.auteur);
    url.searchParams.set('limit', '3');
    url.searchParams.set('fields', 'key,title,author_name,first_publish_year,edition_count,ratings_average,ratings_count,language,subject');
    const response = await fetch(url, { headers: { 'user-agent': UA } });
    if (!response.ok) continue;
    const hit = (await response.json()).docs?.[0];
    if (!hit) continue;
    docs.push({ ...hit, requested: book });
  }

  const rows = [];
  for (const doc of docs.filter((item) => item.title)) {
    const auteur = (doc.author_name ?? []).slice(0, 2).join(', ') || null;
    rows.push({
      titre: doc.title,
      auteur,
      annee: doc.first_publish_year ?? null,
      editions: doc.edition_count ?? null,
      note: doc.ratings_average ? Math.round(doc.ratings_average * 10) / 10 : null,
      votes: doc.ratings_count ?? null,
      url: `https://openlibrary.org${String(doc.key)}`,
      demande: doc.requested?.titre ?? doc.title,
      traductionFr: (doc.language ?? []).includes('fre') ? 'édition française référencée' : null,
      wiki: await resolveWiki(`${doc.title}${doc.author_name?.[0] ? ` ${doc.author_name[0]}` : ''}`),
    });
  }

  rows.sort((a, b) => (b.note ?? 0) - (a.note ?? 0) || (b.editions ?? 0) - (a.editions ?? 0));
  return rows.slice(0, 10).map((row) => ({
    ...row,
    // Un livre n'a pas de note de spectateurs : le nombre d'éditions mesure sa
    // diffusion, pas sa qualité. On ne fabrique donc pas d'indice sans note.
    scores: { note: row.note },
    score: row.note,
    sources: [{ champ: 'édition, auteur, notoriété', url: row.url }],
  }));
}

const parcours = JSON.parse(await readFile(path.join('content', 'parcours', `${slug}.json`), 'utf8'));
const modules = parcours.modules.filter((m) => !only || m.id === only);
await mkdir(outRoot, { recursive: true });

for (const module of modules) {
  const from = module.from ?? 0;
  const to = module.to ?? 2100;

  // Les Map ne survivent pas à JSON.stringify : on met en cache des paires.
  const found = await cached(`cand-${module.id}`, () => candidates(module));
  const titles = found.map(([title]) => title).slice(0, 160);
  const sourceOf = new Map(found);
  const meta = new Map(asPairs(await cached(`meta-${module.id}`, async () => [...(await enrich(titles)).entries()])));

  const rows = [];
  for (const title of titles) {
    const info = meta?.get(title);
    if (!info || !info.kind.some((kind) => FILM.has(kind))) continue;
    rows.push({ title, info });
  }

  const spans = new Map(asPairs(await cached(`periods-${module.id}`, async () => [...(await periods(rows.flatMap((row) => row.info.setIn))).entries()])));
  const people = new Map(asPairs(await cached(`people-${module.id}`, async () => [...(await labels(rows.flatMap((row) => row.info.realisateur))).entries()])));
  const countries = new Map(asPairs(await cached(`countries-${module.id}`, async () => [...(await labels(rows.flatMap((row) => row.info.pays))).entries()])));

  const films = [];
  for (const row of rows) {
    const ratings = await cached(`allocine-${String(row.info.allocine ?? row.title)}`, () => allocineRating(row.info.allocine));
    const verdict = await cached(`acc-${row.title}`, () => accuracy(row.title));
    const pertinence = relevance(row.info.setIn.map((id) => spans?.get(id)), row.span ?? null, from, to);
    const notoriete = Math.min(5, Math.round((row.info.sitelinks / 12) * 10) / 10);
    const publicScore = ratings?.note ?? null;
    films.push({
      titre: cleanTitle(sourceOf.get(row.title) && sourceOf.get(row.title) !== 'Sélection curée' ? sourceOf.get(row.title) : row.title),
      article: row.title,
      annee: row.info.annee,
      // Un libellé non résolu s'écrit « Q1234 » : mieux vaut rien qu'un code.
      realisateur: row.info.realisateur
        .map((id) => people?.get(id))
        .filter((name) => name && !/^Q\d+$/u.test(name))
        .join(', ') || null,
      pays: row.info.pays
        .map((id) => countries?.get(id))
        .filter((name) => name && !/^Q\d+$/u.test(name))
        .join(', ') || null,
      type: row.info.kind.includes('Q5398426') || row.info.kind.includes('Q24856') ? 'série' : 'film',
      scores: { pertinence, notoriete, public: publicScore, qualite: null, exactitude: verdict ? null : null },
      score: average([pertinence, notoriete, publicScore]),
      publicDetail: ratings ? { note: ratings.note, votes: ratings.votes, url: ratings.url, source: 'AlloCiné' } : null,
      exactitude: verdict,
      provenance: sourceOf.get(row.title) ?? null,
      // La page Wikipédia de l'œuvre est déjà résolue : c'est le lien utile.
      wiki: { lang: 'fr', title: row.title },
      wikidata: `https://www.wikidata.org/wiki/${row.info.id}`,
      sources: [
        { champ: 'œuvre, date, réalisation', url: `https://www.wikidata.org/wiki/${row.info.id}` },
        ...(ratings ? [{ champ: 'note spectateurs', url: ratings.url }] : []),
        ...(verdict ? [{ champ: 'véracité historique', url: verdict.url }] : []),
      ],
    });
  }
  // Une œuvre dont l'action ne touche pas la période n'a rien à faire ici :
  // la pertinence est un filtre, pas seulement une composante du score.
  const kept = films.filter((film) => {
    if (film.scores.pertinence === null) return true;
    return film.scores.pertinence >= 2.5;
  });
  kept.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  const livres = await cached(`books-${module.id}`, () => books(module));

  await writeFile(path.join(outRoot, `${module.id}.json`), JSON.stringify({
    moduleId: module.id,
    module: module.title,
    periode: [from, to],
    releve: new Date().toISOString().slice(0, 10),
    films: kept.slice(0, 10),
    livres,
    methode: 'Pertinence = recouvrement entre l’action et la période. Notoriété = nombre de Wikipédias (film) ou d’éditions (livre). Public = note spectateurs AlloCiné. Note = Open Library. Moyenne des seules valeurs mesurées.',
  }, null, 1));

  console.log(`${module.id.padEnd(36)} ${String(kept.slice(0, 10).length)} film(s) · ${String(livres.length)} livre(s) · ${String(kept.filter((f) => f.publicDetail).length)} notés`);
}
