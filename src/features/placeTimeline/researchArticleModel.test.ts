import { describe, expect, it } from 'vitest';
import { articleFromEntity, articleFromProvince } from './researchArticleModel';

describe('articleFromProvince', () => {
  it('reprend le titre Wikipédia et signale un rapprochement approximatif', () => {
    const props = articleFromProvince({
      status: 'ok',
      name: 'Abbruzzi',
      resolution: 'approximate',
      wiki: { title: 'Abruzzes', url: 'https://fr.wikipedia.org/wiki/Abruzzes', license: 'CC BY-SA 4.0' },
      intro: 'Les Abruzzes sont une région.',
      sections: [{ h: 'Histoire', paras: ['Texte.'] }],
      events: [{ year: 1861, title: 'Abbruzzi — date', url: 'https://www.wikidata.org/wiki/Q1' }],
    });
    expect(props.title).toBe('Abruzzes');
    expect(props.approximate).toBe(true);
    expect(props.events).toHaveLength(1);
    expect(props.wiki?.license).toBe('CC BY-SA 4.0');
  });

  it('replie sur le nom quand le corpus n’a pas de titre', () => {
    const props = articleFromProvince({ status: 'ok', name: 'Dauphiné' });
    expect(props.title).toBe('Dauphiné');
    expect(props.approximate).toBeUndefined();
  });
});

describe('articleFromEntity', () => {
  it('préfère le libellé français de l’article', () => {
    const props = articleFromEntity({
      status: 'ok',
      kind: 'ruler',
      id: 'france',
      name: 'France (identifiant)',
      label: 'Royaume de France',
      intro: 'Monarchie.',
      sections: [],
    });
    expect(props.title).toBe('Royaume de France');
  });
});
