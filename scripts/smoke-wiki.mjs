#!/usr/bin/env node
/**
 * Preuve visuelle du lecteur Wikipédia, dans un vrai navigateur.
 *
 * Le défaut corrigé était un fond blanc sous le texte : on vérifie donc, pour
 * chaque page ouverte, que le canevas est sombre, que la page grandit avec son
 * contenu et que le texte est présent.
 *
 * Usage :
 *   node scripts/smoke-wiki.mjs http://localhost:5199            # 8 pages réparties
 *   node scripts/smoke-wiki.mjs http://localhost:5199 --all      # toutes les cibles
 *   node scripts/smoke-wiki.mjs http://localhost:5199 --limit 20
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const BASE = process.argv[2] ?? 'http://localhost:5199';
const all = process.argv.includes('--all');
const limitArg = process.argv.indexOf('--limit');
const limit = all ? Infinity : limitArg > 0 ? Number(process.argv[limitArg + 1]) : 8;

const index = JSON.parse(readFileSync('content/wiki-targets.json', 'utf8'));
const ok = index.results.filter((entry) => entry.status === 'ok');

/** Échantillon réparti sur toute la liste, plus les pages les plus courtes. */
function sample(list, count) {
  if (count >= list.length) return list;
  const picked = new Map();
  const step = Math.max(1, Math.floor(list.length / count));
  for (let index_ = 0; index_ < list.length && picked.size < count - 2; index_ += step) {
    picked.set(list[index_].title, list[index_]);
  }
  // Les plus courtes sont les plus fragiles : on les ajoute toujours.
  for (const entry of [...list].sort((a, b) => a.bytes - b.bytes).slice(0, 2)) picked.set(entry.title, entry);
  return [...picked.values()];
}

const targets = sample(ok, limit);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1658, height: 1150 } });
const failures = [];

try {
  for (const target of targets) {
    const url = `${BASE}/#/wiki/${target.lang}/${encodeURIComponent(target.title)}`;
    // Un changement de hash ne recharge pas la page : on force le rechargement.
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.body.innerText.includes('Chargement…'), { timeout: 45000 }).catch(() => {});
    await page.evaluate(() => { window.scrollTo(0, 900); });

    const measure = await page.evaluate(() => {
      const body = getComputedStyle(document.body).backgroundColor;
      const pageEl = document.querySelector('[class*="_page_"]');
      const rect = pageEl ? pageEl.getBoundingClientRect() : null;
      const html = document.body.innerText.length;
      return { body, pageHeight: rect ? Math.round(rect.height) : 0, docHeight: document.documentElement.scrollHeight, chars: html };
    });

    const dark = /rgb\((?:1[0-9]|[0-9]), (?:1[0-9]|[0-9]), (?:1[0-9]|[0-9])\)/u.test(measure.body);
    const grows = measure.pageHeight + 2 >= measure.docHeight;
    const readable = measure.chars > 400;
    const passing = dark && grows && readable;
    console.log(`${passing ? '✓' : '✗'} ${target.lang}:${target.title} — ${String(measure.chars)} car., page ${String(measure.pageHeight)} / doc ${String(measure.docHeight)}, fond ${measure.body}`);
    if (!passing) failures.push({ target, measure });
  }
} finally {
  await browser.close();
}

console.log(`\n${String(targets.length - failures.length)}/${String(targets.length)} pages conformes`);
if (failures.length > 0) process.exit(1);
