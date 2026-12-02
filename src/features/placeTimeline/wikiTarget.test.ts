import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearWikiCache,
  resolveBySearch,
  resolveEntityTarget,
  resolveExactTitle,
  resolveProvinceTitle,
  wikiUrl,
} from './wikiTarget';

const fetcherReturning = (map: Record<string, unknown>): ((url: string) => Promise<unknown>) =>
  vi.fn((url: string) => {
    const key = Object.keys(map).find((marker) => url.includes(marker));
    if (!key) return Promise.reject(new Error(`URL inattendue: ${url}`));
    return Promise.resolve(map[key]);
  });

const pageFound = (title: string): unknown => ({ query: { pages: { 1: { title } } } });
const pageMissing = (): unknown => ({ query: { pages: { '-1': { missing: '' } } } });

describe('wikiTarget — résolution de province', () => {
  beforeEach(() => {
    clearWikiCache();
    localStorage.clear();
  });

  it('accepte un titre exact', async () => {
    const fetcher = fetcherReturning({ 'titles=Dauphin%C3%A9': pageFound('Dauphiné') });
    const target = await resolveProvinceTitle('Dauphiné', fetcher);
    expect(target).toEqual({
      lang: 'fr',
      title: 'Dauphiné',
      url: 'https://fr.wikipedia.org/wiki/Dauphin%C3%A9',
      source: 'exact',
    });
  });

  it('retombe sur la recherche quand le titre exact manque', async () => {
    const fetcher = fetcherReturning({
      'list=search': { query: { search: [{ title: 'Thessalonique' }] } },
      'titles=Salonica': pageMissing(),
    });
    // « Salonica » ne correspond pas à « Thessalonique » : le résultat est
    // rejeté, c'est le comportement voulu (pas d'homonyme inventé).
    const rejected = await resolveProvinceTitle('Salonica', fetcher);
    expect(rejected).toBeNull();
  });

  it('accepte une recherche dont le titre normalisé est identique', async () => {
    const fetcher = fetcherReturning({
      'list=search': { query: { search: [{ title: 'Mazandéran' }] } },
      'titles=Mazand%C3%A9ran': pageMissing(),
    });
    const target = await resolveProvinceTitle('Mazandéran', fetcher);
    expect(target?.source).toBe('search');
    expect(target?.title).toBe('Mazandéran');
  });

  it('renvoie null quand rien ne correspond', async () => {
    const fetcher = fetcherReturning({
      'list=search': { query: { search: [{ title: 'Autre chose' }] } },
      'titles=Nizhe-Kolymsk': pageMissing(),
    });
    expect(await resolveProvinceTitle('Nizhe-Kolymsk', fetcher)).toBeNull();
  });

  it('ne requête qu’une fois grâce au cache', async () => {
    const fetcher = fetcherReturning({ 'titles=Dauphin%C3%A9': pageFound('Dauphiné') });
    await resolveProvinceTitle('Dauphiné', fetcher);
    await resolveProvinceTitle('Dauphiné', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('wikiTarget — résolution d’entité', () => {
  beforeEach(() => {
    clearWikiCache();
    localStorage.clear();
  });

  it('résout le slug enwiki vers le titre français via Wikidata', async () => {
    const fetcher = fetcherReturning({
      'wbgetentities': { entities: { Q1: { sitelinks: { frwiki: { title: 'Caréliens' } } } } },
    });
    const target = await resolveEntityTarget({ name: 'Karelian', enwikiSlug: 'Karelians' }, fetcher);
    expect(target.title).toBe('Caréliens');
    expect(target.source).toBe('metadata');
  });

  it('replie sur le titre exact du nom quand le slug échoue', async () => {
    const fetcher = fetcherReturning({
      'wbgetentities': { entities: {} },
      'titles=Catholicisme': pageFound('Catholicisme'),
    });
    const target = await resolveEntityTarget({ name: 'Catholicisme', enwikiSlug: 'Catholic_Church' }, fetcher);
    expect(target.source).toBe('exact');
  });

  it('replie sur un lien direct en dernier recours, jamais une invention', async () => {
    const fetcher = fetcherReturning({
      'wbgetentities': { entities: {} },
      'titles=Peuple%20inconnu': pageMissing(),
    });
    const target = await resolveEntityTarget({ name: 'Peuple inconnu', enwikiSlug: 'Unknown_people' }, fetcher);
    expect(target.source).toBe('fallback');
    expect(target.url).toBe(wikiUrl('Peuple inconnu'));
  });
});

describe('wikiTarget — utilitaires', () => {
  it('encode les titres avec espaces', () => {
    expect(wikiUrl('Empire byzantin')).toBe('https://fr.wikipedia.org/wiki/Empire_byzantin');
  });

  it('expose la recherche stricte', async () => {
    const fetcher = fetcherReturning({
      'list=search': { query: { search: [{ title: 'Karaman' }, { title: 'Karaman (province)' }] } },
    });
    expect(await resolveBySearch('karaman', fetcher)).toBe('Karaman');
  });

  it('lit le titre exact', async () => {
    const fetcher = fetcherReturning({ 'titles=France': pageFound('France') });
    expect(await resolveExactTitle('France', fetcher)).toBe('France');
  });
});
