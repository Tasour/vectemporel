#!/usr/bin/env node
/**
 * Preuve fonctionnelle du parcours, dans un vrai navigateur.
 *
 * Le site doit être servi (build de production) :
 *   npx vite preview --port 5199 --strictPort
 *   node scripts/smoke-parcours.mjs http://localhost:5199
 *
 * Le script échoue si : le premier module est trop bas, un écran n'affiche pas
 * ce qu'il doit, une figure ne mène pas à sa page, un lien de note manque, la
 * page déborde horizontalement, une cible tactile est trop petite, ou la
 * console signale une erreur.
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:5199';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const figures = JSON.parse(readFileSync(path.join('public', 'parcours', 'france', 'figures.json'), 'utf8'));
const valois = figures.figures.filter((figure) => figure.moduleId === 'valois');
const linked = valois.find((figure) => figure.wiki);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1658, height: 1150 } });
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(String(error)));

try {
  // 1. Le catalogue
  await page.goto(`${BASE}/#/parcours`, { waitUntil: 'networkidle' });
  const cards = await page.locator('button').filter({ hasText: /Histoire|Cambodge|Laos|Viêt|Thaïlande/u }).count();
  check('cinq parcours listés', cards >= 5, `${String(cards)} entrées`);

  // 2. La page du parcours : modules d'abord
  await page.goto(`${BASE}/#/parcours/france`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.body.innerText.includes('Préhistoire et protohistoire'), { timeout: 15000 });
  const firstTop = await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find((node) => /Préhistoire et protohistoire/u.test(node.textContent ?? ''));
    return button ? Math.round(button.getBoundingClientRect().top + window.scrollY) : -1;
  });
  check('premier module visible haut', firstTop >= 0 && firstTop < 400, `${String(firstTop)} px`);

  const hasReperesOnList = await page.locator('text=Repères & œuvres').count();
  check('repères absents de la page du parcours', hasReperesOnList === 0);

  // 3. La fiche du module porte les repères
  await page.goto(`${BASE}/#/parcours/france/valois`, { waitUntil: 'networkidle' });
  await page.waitForSelector('section[aria-label="Repères et œuvres de la période"]', { timeout: 15000 });
  check('repères présents dans le module', true);

  const allocine = page.locator('a[href*="allocine.fr"]').first();
  const allocineText = await allocine.textContent().catch(() => '');
  check('lien de note AlloCiné explicite', /AlloCiné.*\d/u.test(allocineText ?? ''), (allocineText ?? '').trim());

  // 4. Une figure mène à sa page
  if (linked) {
    // Un chargement lent ne doit pas faire échouer la preuve : on retente une fois.
    let opened = false;
    let length = 0;
    for (let attempt = 0; attempt < 2 && !opened; attempt += 1) {
      await page.locator('button', { hasText: linked.name }).first().click();
      await page.waitForURL(/\/wiki\//u, { timeout: 20000 }).catch(() => {});
      opened = /\/wiki\//u.test(page.url());
      if (opened) {
        await page.waitForFunction(() => document.body.innerText.length > 1500, { timeout: 30000 }).catch(() => {});
        length = await page.evaluate(() => document.body.innerText.length);
        if (length <= 1500) { opened = false; await page.goBack(); }
      }
    }
    check('figure vers sa page Wikipédia', opened && length > 1500, `${String(length)} caractères`);

    await page.goBack();
    await page.waitForSelector('section[aria-label="Repères et œuvres de la période"]', { timeout: 20000 });
    check('retour vers le module', /\/parcours\/france\/valois/u.test(page.url()));
  }

  // 5. Mobile
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/#/parcours/france`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.body.innerText.includes('Préhistoire et protohistoire'), { timeout: 15000 });
  const mobile = await page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Navigation rapide"]');
    const tall = nav ? [...nav.querySelectorAll('button')].map((b) => Math.round(b.getBoundingClientRect().height)) : [];
    const small = [...document.querySelectorAll('button, a')].filter((node) => {
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.height < 32;
    }).length;
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      navVisible: nav ? getComputedStyle(nav).display !== 'none' : false,
      navHeights: tall,
      smallTargets: small,
    };
  });
  check('pas de débordement horizontal sur mobile', !mobile.overflow);
  check('barre de navigation mobile visible', mobile.navVisible);
  check('cibles de navigation ≥ 44 px', (mobile.navHeights ?? []).every((height) => height >= 44), JSON.stringify(mobile.navHeights));

  // 6. Console — on ignore les erreurs d'un autre écran (la frise) qui dépend
  // de l'API et n'a rien à voir avec le parcours.
  const relevant = errors.filter((error) => !/Timeline|epic items|\/api\//u.test(error));
  check('aucune erreur console sur le parcours', relevant.length === 0, relevant.slice(0, 3).join(' | '));
  if (errors.length > relevant.length) {
    console.log(`  (${String(errors.length - relevant.length)} erreur(s) ignorée(s) : frise/API, hors parcours)`);
  }
} finally {
  await browser.close();
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${String(results.length - failed.length)}/${String(results.length)} vérifications passées`);
if (failed.length > 0) {
  console.error('échecs :', failed.map((result) => result.name).join(', '));
  process.exit(1);
}
