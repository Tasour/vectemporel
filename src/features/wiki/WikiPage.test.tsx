/**
 * Lecteur Wikipédia : le fond, l'attribution, le retour.
 *
 * Le défaut corrigé ici était visuel : le lecteur peint un fond sombre, mais
 * `#root` garde la hauteur de l'écran ; au-delà, le blanc du thème clair
 * apparaissait sous le texte. On vérifie donc la classe qui peint le canevas,
 * et on fige les règles CSS qui l'accompagnent pour qu'elles ne disparaissent
 * pas en silence.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { WikiPage } from './WikiPage';

const articleHtml = `<div class="mw-parser-output">
  <table class="infobox"><tbody><tr><th>Naissance</th><td>538</td></tr></tbody></table>
  <p>Grégoire de Tours, évêque et historien, écrit l'Histoire des Francs.</p>
  <figure><img src="https://upload.wikimedia.org/x.jpg" alt="Statue" /></figure>
</div>`;

function stubWikipedia(): void {
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('action=parse')) {
      return Promise.resolve(new Response(JSON.stringify({
        parse: { title: 'Grégoire de Tours', text: { '*': articleHtml } },
      }), { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ query: { pages: {} } }), { status: 200 }));
  }));
}

function renderAt(route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <Routes>
        <Route path="/wiki/:lang/:title" element={<WikiPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('WikiPage', () => {
  beforeEach(() => {
    stubWikipedia();
    document.body.className = '';
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    document.body.className = '';
  });

  it('peint le canevas pendant l’ouverture et le rend au départ', () => {
    const view = renderAt('/wiki/fr/Gr%C3%A9goire%20de%20Tours');
    expect(document.body.classList.contains('wiki-open')).toBe(true);
    view.unmount();
    expect(document.body.classList.contains('wiki-open')).toBe(false);
  });

  it('affiche l’article et son attribution', async () => {
    renderAt('/wiki/fr/Gr%C3%A9goire%20de%20Tours');
    await waitFor(() => {
      expect(screen.getByText(/Histoire des Francs/u)).toBeTruthy();
    });
    expect(screen.getByText(/CC BY-SA/u)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Grégoire');
  });

  it('n’injecte aucun style ni gestionnaire d’événement', async () => {
    renderAt('/wiki/fr/Gr%C3%A9goire%20de%20Tours');
    await waitFor(() => {
      expect(screen.getByText(/Histoire des Francs/u)).toBeTruthy();
    });
    const article = document.querySelector('article');
    expect(article?.querySelector('style')).toBeNull();
    expect(article?.innerHTML).not.toMatch(/style=|onclick=/u);
    expect(article?.innerHTML).toContain('Statue');
  });

  it('garde un titre lisible quand la page est indisponible', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 500 }))));
    renderAt('/wiki/fr/Page%20inconnue');
    await waitFor(() => {
      expect(screen.getByText(/pas disponible/u)).toBeTruthy();
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Page inconnue');
  });
});

describe('règles de fond du lecteur', () => {
  const root = path.join(process.cwd(), 'src');

  it('peint le canevas sombre pour la page wiki', () => {
    const css = readFileSync(path.join(root, 'styles', 'global.css'), 'utf8');
    const rule = /body\.wiki-open\s*\{[^}]*background-color:\s*#0f1113/iu;
    expect(rule.test(css), 'règle body.wiki-open absente de global.css').toBe(true);
  });

  it('laisse la page grandir avec son contenu', () => {
    const css = readFileSync(path.join(root, 'features', 'wiki', 'Wiki.module.css'), 'utf8');
    const page = /\.page\s*\{[^}]*flex:\s*1 0 auto/iu;
    const main = /\.main\s*\{[^}]*flex:\s*1 0 auto/iu;
    expect(page.test(css), '.page doit porter flex: 1 0 auto').toBe(true);
    expect(main.test(css), '.main doit porter flex: 1 0 auto').toBe(true);
  });
});
