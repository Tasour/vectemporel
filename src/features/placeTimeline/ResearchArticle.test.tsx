import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ResearchArticle } from './ResearchArticle';

const blocks = [
  { t: 'h2' as const, text: 'Histoire' },
  {
    t: 'p' as const,
    runs: [
      { t: 'Le Dauphiné est' },
      { t: 'rattaché à la France', href: 'https://fr.wikipedia.org/wiki/Dauphin%C3%A9' },
      { t: 'en 1349.' },
    ],
  },
  { t: 'img' as const, src: 'https://upload.wikimedia.org/a.jpg', alt: 'Carte', caption: 'Le Dauphiné en 1349' },
  { t: 'ul' as const, items: [[{ t: 'Grenoble' }, { t: 'Vienne' }]] },
];

describe('ResearchArticle — blocs', () => {
  it('rend titres, paragraphes, liens, images et listes', () => {
    render(<ResearchArticle title="Dauphiné" blocks={blocks} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Dauphiné' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Histoire' })).toBeInTheDocument();
    expect(screen.getByText(/Le Dauphiné est/)).toBeInTheDocument();

    const link = screen.getByRole('link', { name: 'rattaché à la France' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    const image = screen.getByRole('img', { name: 'Carte' });
    expect(image).toHaveAttribute('loading', 'lazy');
    expect(screen.getByText('Le Dauphiné en 1349')).toBeInTheDocument();
    expect(screen.getByText('Grenoble')).toBeInTheDocument();
  });

  it('sépare les fragments par une espace, sans coller les mots', () => {
    render(<ResearchArticle title="Test" blocks={[{ t: 'p', runs: [{ t: 'Sibérie' }, { t: 'orientale' }] }]} />);
    const article = screen.getByTestId('research-article');
    const paragraph = [...article.querySelectorAll('p')].find((node) => node.textContent.includes('Sibérie'));
    expect(paragraph?.textContent).toBe('Sibérie orientale');
  });

  it('annonce une traduction automatique et sa langue source', () => {
    render(<ResearchArticle
      title="Sibérie occidentale"
      blocks={blocks}
      translated
      source={{ lang: 'ru', title: 'Западная Сибирь', url: 'https://ru.wikipedia.org/wiki/x' }}
    />);
    expect(screen.getByTestId('research-provenance').textContent).toContain('Article en russe');
    expect(screen.getByText(/traduction automatique locale/)).toBeInTheDocument();
  });

  it('signale un extrait tronqué', () => {
    render(<ResearchArticle title="Test" blocks={blocks} truncated />);
    expect(screen.getByText(/extrait tronqué/)).toBeInTheDocument();
  });

  it('propose l’article français quand il existe', () => {
    render(<ResearchArticle
      title="Sibérie occidentale"
      blocks={blocks}
      translated
      source={{ lang: 'ru', title: 'Западная Сибирь', url: 'https://ru.wikipedia.org/wiki/x', bytes: 30000 }}
      frenchAlternative={{ title: 'Sibérie', url: 'https://fr.wikipedia.org/wiki/Sib%C3%A9rie', bytes: 12000 }}
    />);
    const link = screen.getByRole('link', { name: 'Sibérie' });
    expect(link).toHaveAttribute('href', 'https://fr.wikipedia.org/wiki/Sib%C3%A9rie');
    expect(screen.getByText(/Un article français existe/)).toBeInTheDocument();
  });

  it('retombe sur les sections de la v1', () => {
    render(<ResearchArticle title="Ancien" sections={[{ h: 'Histoire', paras: ['Texte ancien.'] }]} />);
    expect(screen.getByText('Texte ancien.')).toBeInTheDocument();
  });
});
