/**
 * Cache de traduction : la clé, et la dégradation propre.
 *
 * Le reste du module s'appuie sur IndexedDB, absent de jsdom : le contrat qui
 * compte ici est de **ne jamais jeter** quand le stockage manque. Un cache
 * indisponible doit renvoyer `null` et laisser l'application continuer.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CAP_BYTES, evict, hashText, readArticle, readDict, writeArticle } from './translationCache';

describe('hashText', () => {
  it('produit une empreinte stable', () => {
    expect(hashText('Bonjour')).toBe(hashText('Bonjour'));
  });

  it('change au moindre caractère', () => {
    expect(hashText('Bonjour')).not.toBe(hashText('Bonjour '));
    expect(hashText('a')).not.toBe(hashText('b'));
  });

  it('reste de l’ordre de l’hexadécimal 32 bits', () => {
    expect(hashText('x'.repeat(5000))).toMatch(/^[0-9a-f]{1,8}$/u);
  });

  it('accepte une chaîne vide', () => {
    expect(hashText('')).toMatch(/^[0-9a-f]{1,8}$/u);
  });
});

describe('dégradation sans IndexedDB', () => {
  it('lit un article comme absent', async () => {
    await expect(readArticle('slug', 1, 'hash')).resolves.toBeNull();
  });

  it('écrit sans échouer', async () => {
    await expect(writeArticle({
      slug: 'slug',
      version: 1,
      lang: 'fr',
      sourceHash: 'hash',
      texts: ['a'],
      complete: true,
    })).resolves.toBeUndefined();
  });

  it('lit un dictionnaire vide', async () => {
    const dict = await readDict(['abc', 'def']);
    expect(dict).toBeInstanceOf(Map);
    expect(dict.size).toBe(0);
  });

  it('purge sans échouer', async () => {
    await expect(evict()).resolves.toBeUndefined();
  });
});

describe('plafond de cache', () => {
  it('vaut 12 Mo par défaut', () => {
    expect(DEFAULT_CAP_BYTES).toBe(12 * 1024 * 1024);
  });
});
