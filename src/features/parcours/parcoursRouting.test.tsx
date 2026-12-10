/**
 * Routage : une adresse = un écran, y compris corrigée.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ParcoursPage } from './ParcoursPage';
import { WikiPage } from '../wiki/WikiPage';

const ROOT = path.join(process.cwd(), 'public', 'parcours');
const read = (file: string): unknown => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));

/** Affiche l'URL courante : c'est elle qu'on vérifie, pas un état interne. */
function LocationProbe(): React.ReactElement {
  const location = useLocation();
  return <p data-testid="url">{`${location.pathname}${location.search}`}</p>;
}

function installFetch(): void {
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('wikipedia.org')) {
      if (url.includes('action=parse')) {
        return Promise.resolve(new Response(JSON.stringify({
          parse: {
            title: 'Bertrand du Guesclin',
            text: { '*': '<p>Bertrand du Guesclin, connétable de France, mène la reconquête.</p>' },
          },
        }), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({
        query: { pages: { 1: { extract: 'Bertrand du Guesclin, connétable de France, mène la reconquête du royaume.' } } },
      }), { status: 200 }));
    }
    const file = url.split('/parcours/')[1];
    if (!file) return Promise.resolve(new Response('{}', { status: 404 }));
    try {
      return Promise.resolve(new Response(JSON.stringify(read(file.split('?')[0] ?? '')), { status: 200 }));
    } catch {
      return Promise.resolve(new Response('{}', { status: 404 }));
    }
  }));
}

function renderAt(route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <LocationProbe />
      <Routes>
        <Route path="/parcours/:slug" element={<ParcoursPage />} />
        <Route path="/parcours/:slug/:moduleId" element={<ParcoursPage />} />
        <Route path="/parcours/:slug/:moduleId/:blockId" element={<ParcoursPage />} />
        <Route path="/wiki/:lang/:title" element={<WikiPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const index = read('france/index.json') as {
  modules: { id: string; chapters: { axes: { blocks: { id: string }[] }[] }[] }[];
};

/** Un bloc réel, avec le module auquel il appartient. */
const sample = (() => {
  for (const module of index.modules) {
    for (const chapter of module.chapters) {
      for (const axis of chapter.axes) {
        for (const block of axis.blocks) {
          if (block.id.includes('--')) return { moduleId: module.id, blockId: block.id.split('--').pop() ?? block.id, full: block.id };
        }
      }
    }
  }
  return null;
})();

describe('routage du parcours', () => {
  beforeEach(() => {
    installFetch();
    window.localStorage.clear();
  });

  it('ouvre la liste à /parcours/:slug', async () => {
    renderAt('/parcours/france');
    await waitFor(() => {
      expect(screen.getByTestId('url').textContent).toBe('/parcours/france');
    });
    expect(await screen.findByRole('heading', { name: /Histoire de France/u })).toBeTruthy();
  });

  it('ouvre un module à /parcours/:slug/:moduleId', async () => {
    renderAt('/parcours/france/valois');
    const headings = await screen.findAllByRole('heading', { name: /Les Valois/u });
    expect(headings.length).toBeGreaterThan(0);
  });

  it('ouvre un bloc par son adresse courte', async () => {
    if (!sample) return;
    renderAt(`/parcours/france/${sample.moduleId}/${sample.blockId}`);
    await waitFor(() => {
      expect(screen.getByTestId('url').textContent).toContain(`${sample.moduleId}/${sample.blockId}`);
    });
  });

  it('corrige une adresse qui nomme le mauvais module', async () => {
    if (!sample) return;
    renderAt(`/parcours/france/xixe/${sample.blockId}`);
    await waitFor(() => {
      expect(screen.getByTestId('url').textContent).toMatch(new RegExp(`/parcours/france/${sample.moduleId}/${sample.blockId}`, 'u'));
    }, { timeout: 4000 });
  });

  it('retombe sur la liste pour un module inconnu', async () => {
    renderAt('/parcours/france/module-qui-nexiste-pas');
    await waitFor(() => {
      expect(screen.getByTestId('url').textContent).toBe('/parcours/france/module-qui-nexiste-pas');
    });
    expect(await screen.findByRole('heading', { name: /Histoire de France/u })).toBeTruthy();
  });

  it('affiche la page wiki demandée', async () => {
    renderAt('/wiki/fr/Bertrand%20du%20Guesclin');
    await waitFor(() => {
      expect(screen.getByText(/connétable de France/u)).toBeTruthy();
    }, { timeout: 15000 });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Guesclin');
  });
});
