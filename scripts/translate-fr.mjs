#!/usr/bin/env node
/**
 * Traduction française d'un texte, hors ligne après le premier passage.
 *
 * Même service que la traduction à l'écran de l'application (endpoint public
 * `translate_a/single`, client `gtx`) : le cours affiché et le cours traduit au
 * build ne peuvent donc pas diverger de méthode. Chaque fragment traduit est
 * mis en cache sur disque, indexé par son empreinte, ce qui rend le script
 * reprenable et rend la curation reproductible.
 *
 * Usage :
 *   node scripts/translate-fr.mjs <lang> <fichier-entrée.txt> <fichier-sortie.txt>
 *   node scripts/translate-fr.mjs --text <lang> "texte à traduire"
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';

const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const CACHE_DIR = path.join('.cache', 'translate');
const CHUNK_CHARS = 1_800;

const exists = (file) => access(file).then(() => true, () => false);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Coupe en morceaux <= CHUNK_CHARS sans couper un mot. */
export function chunk(text, size = CHUNK_CHARS) {
  const parts = [];
  let rest = text;
  while (rest.length > size) {
    let cut = rest.lastIndexOf(' ', size);
    if (cut < size * 0.5) cut = size;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest.length) parts.push(rest);
  return parts;
}

async function translateChunk(lang, text) {
  const key = createHash('sha1').update(`${lang}\u0000${text}`).digest('hex');
  const file = path.join(CACHE_DIR, `${key}.json`);
  if (await exists(file)) {
    const hit = JSON.parse(await readFile(file, 'utf8'));
    return hit.fr;
  }

  const url = `${ENDPOINT}?client=gtx&sl=${encodeURIComponent(lang)}&tl=fr&dt=t&dj=1&q=${encodeURIComponent(text)}`;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      if (response.status === 429) {
        await sleep(2_000 * attempt * attempt);
        continue;
      }
      const body = await response.text();
      if (!body.trimStart().startsWith('{')) {
        await sleep(1_500 * attempt);
        continue;
      }
      const payload = JSON.parse(body);
      const fr = (payload.sentences ?? []).map((s) => s.trans ?? '').join('').trim();
      if (!fr) {
        await sleep(1_500 * attempt);
        continue;
      }
      await writeFile(file, JSON.stringify({ lang, fr }, null, 0));
      return fr;
    } catch {
      await sleep(1_500 * attempt);
    }
  }
  throw new Error(`traduction impossible (${lang}, ${String(text.length)} caractères)`);
}

export async function translate(lang, text) {
  if (!text.trim()) return '';
  if (lang === 'fr') return text;
  await mkdir(CACHE_DIR, { recursive: true });
  const parts = chunk(text);
  const out = [];
  for (const part of parts) {
    out.push(await translateChunk(lang, part));
    await sleep(120);
  }
  return out.join(' ');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args[0] === '--text') {
    const [, lang, ...rest] = args;
    console.log(await translate(lang, rest.join(' ')));
  } else {
    const [lang, input, output] = args;
    if (!lang || !input || !output) {
      console.error('usage : node scripts/translate-fr.mjs <lang> <entrée.txt> <sortie.txt>');
      process.exit(1);
    }
    const text = await readFile(input, 'utf8');
    const fr = await translate(lang, text);
    await writeFile(output, fr.endsWith('\n') ? fr : `${fr}\n`);
    console.log(`${input} → ${output} (${lang} → fr, ${String(fr.length)} caractères)`);
  }
}
