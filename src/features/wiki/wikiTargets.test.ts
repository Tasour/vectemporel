/**
 * Ouverture de **toutes** les pages Wikipédia de l'application.
 *
 * Une figure, un film ou un livre mène à une page : elle doit exister, ne pas
 * être une page d'homonymie et contenir assez de texte pour valoir le détour.
 * L'index est produit par `node scripts/check-wiki-targets.mjs` et versionné ;
 * ce test garantit les 100 % sans appel réseau.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const INDEX = path.join(ROOT, 'content', 'wiki-targets.json');
const PARCOURS = ['france', 'cambodge', 'laos', 'vietnam', 'thailande'];

interface Target {
  lang: string;
  title: string;
  requested: string;
  status: 'ok' | 'absent' | 'homonymie';
  bytes: number;
  origins: string[];
}

const index = JSON.parse(readFileSync(INDEX, 'utf8')) as { total: number; results: Target[] };
const byKey = new Map(index.results.map((entry) => [`${entry.lang}:${entry.title}`, entry]));

/** Toutes les cibles réellement publiées, avec leur origine. */
function publishedTargets(): { key: string; origin: string }[] {
  const out: { key: string; origin: string }[] = [];
  for (const slug of PARCOURS) {
    const figuresPath = path.join(ROOT, 'public', 'parcours', slug, 'figures.json');
    if (existsSync(figuresPath)) {
      const data = JSON.parse(readFileSync(figuresPath, 'utf8')) as { figures: { name: string; wiki?: { lang: string; title: string } | null }[] };
      for (const figure of data.figures) {
        if (figure.wiki) out.push({ key: `${figure.wiki.lang}:${figure.wiki.title}`, origin: `${slug}:figure:${figure.name}` });
      }
    }
    const dir = path.join(ROOT, 'public', 'parcours', slug, 'further');
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
      const data = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as {
        films?: { titre: string; wiki?: { lang: string; title: string } | null }[];
        livres?: { titre: string; wiki?: { lang: string; title: string } | null }[];
      };
      for (const work of [...(data.films ?? []), ...(data.livres ?? [])]) {
        if (work.wiki) out.push({ key: `${work.wiki.lang}:${work.wiki.title}`, origin: `${slug}:${file.replace(/\.json$/u, '')}:${work.titre}` });
      }
    }
  }
  return out;
}

describe('cibles Wikipédia', () => {
  const published = publishedTargets();
  const keys = [...new Set(published.map((entry) => entry.key))];

  it('couvre toutes les cibles publiées', () => {
    expect(keys.length).toBeGreaterThan(600);
    expect(index.total).toBe(index.results.length);
    expect(index.results.length).toBeGreaterThanOrEqual(keys.length);
  });

  it('n’oublie aucune cible dans l’index', () => {
    const missing = keys.filter((key) => !byKey.has(key));
    expect(missing.slice(0, 10), `${String(missing.length)} cible(s) absente(s) de l’index`).toEqual([]);
  });

  it('n’a aucune page absente ni page d’homonymie', () => {
    const broken = index.results.filter((entry) => entry.status !== 'ok');
    expect(broken, broken.map((entry) => `${entry.lang}:${entry.requested} (${entry.status})`).join(' | ')).toEqual([]);
  });

  it('n’ouvre pas de page vide', () => {
    const empty = index.results.filter((entry) => entry.bytes < 500);
    expect(empty, empty.map((entry) => `${entry.lang}:${entry.title} ${String(entry.bytes)} o`).join(' | ')).toEqual([]);
  });

  it('garde au moins 95 % de pages substantielles', () => {
    const solid = index.results.filter((entry) => entry.bytes >= 2000).length;
    expect(solid / index.results.length).toBeGreaterThanOrEqual(0.95);
  });

  it('déclare la langue et un titre pour chaque cible', () => {
    for (const entry of index.results) {
      expect(['fr', 'en'], entry.requested).toContain(entry.lang);
      expect(entry.title.trim().length, entry.requested).toBeGreaterThan(0);
    }
  });
});
