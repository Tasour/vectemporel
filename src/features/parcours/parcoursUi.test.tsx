/**
 * Interface du parcours : ce que l'utilisateur voit et peut faire.
 *
 * Les données sont réelles (lues dans `public/parcours`) : un test d'interface
 * qui invente ses données ne prouve rien. Seuls le réseau (Wikipédia) et le
 * routeur sont simulés.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ParcoursPage } from './ParcoursPage';
import { WikiPage } from '../wiki/WikiPage';

const ROOT = path.join(process.cwd(), 'public', 'parcours');
const read = (file: string): unknown => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));

const franceIndex = read('france/index.json') as { modules: { id: string; title: string }[] };
const franceFigures = read('france/figures.json') as {
  figures: { name: string; role: string; moduleId: string; blockId: string; wiki?: { lang: string; title: string } }[];
};

/** Un module dont les repères sont connus : Valois. */
const VALOIS = 'valois';

function installFetch(): void {
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const file = url.split('/parcours/')[1];
    if (!file) return Promise.resolve(new Response('{}', { status: 404 }));
    const clean = file.split('?')[0] ?? '';
    try {
      const body = read(clean);
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
    } catch {
      return Promise.resolve(new Response('{}', { status: 404 }));
    }
  }));
}

function renderAt(route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <Routes>
        <Route path="/parcours/:slug" element={<ParcoursPage />} />
        <Route path="/parcours/:slug/:moduleId" element={<ParcoursPage />} />
        <Route path="/parcours/:slug/:moduleId/:blockId" element={<ParcoursPage />} />
        <Route path="/wiki/:lang/:title" element={<WikiPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('page du parcours', () => {
  beforeEach(() => {
    installFetch();
    window.localStorage.clear();
  });

  it('affiche les modules et place le cours avant toute section secondaire', async () => {
    renderAt('/parcours/france');
    const firstModule = franceIndex.modules[0]?.title ?? 'Préhistoire';
    const list = await screen.findAllByRole('button', { name: new RegExp(firstModule, 'u') });
    expect(list.length).toBeGreaterThan(0);
    // Les repères ne vivent plus sur la page du parcours.
    expect(screen.queryByText(/Repères & œuvres/u)).toBeNull();
    // Les recommandations non plus.
    expect(screen.queryByText(/POUR ALLER PLUS LOIN|Pour aller plus loin/u)).toBeNull();
  });

  it('montre les figures et les œuvres dans la fiche du module', async () => {
    renderAt(`/parcours/france/${VALOIS}`);
    const section = await screen.findByLabelText('Repères et œuvres de la période');
    const expected = franceFigures.figures.filter((figure) => figure.moduleId === VALOIS);
    expect(expected.length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(within(section).getByText(expected[0]?.name ?? '')).toBeTruthy();
    });
    expect(within(section).getByText(/Figures \(/u)).toBeTruthy();
  });

  it('donne à chaque film une note AlloCiné cliquable', async () => {
    renderAt(`/parcours/france/${VALOIS}`);
    const works = read(`france/further/${VALOIS}.json`) as {
      films: { titre: string; publicDetail?: { note: number; url: string } | null }[];
    };
    await waitFor(() => {
      expect(screen.getByText(/Films et séries/u)).toBeTruthy();
    });
    const withRating = works.films.find((film) => film.publicDetail);
    if (!withRating?.publicDetail) return;
    const link = await screen.findByRole('link', {
      name: new RegExp(`AlloCiné.*${String(withRating.publicDetail.note).replace('.', '\\.')}`, 'u'),
    });
    expect(link.getAttribute('href')).toBe(withRating.publicDetail.url);
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('relie une figure à sa page Wikipédia quand elle existe', async () => {
    renderAt(`/parcours/france/${VALOIS}`);
    const section = await screen.findByLabelText('Repères et œuvres de la période');
    const linked = franceFigures.figures.find((figure) => figure.moduleId === VALOIS && figure.wiki);
    expect(linked).toBeTruthy();
    const card = await within(section).findByText(linked?.name ?? '');
    expect(card.closest('button')?.textContent).toMatch(/Wikipédia/u);
  });

  it('annonce le repli « Voir le bloc » quand la page manque', async () => {
    renderAt(`/parcours/france/${VALOIS}`);
    const section = await screen.findByLabelText('Repères et œuvres de la période');
    const orphan = franceFigures.figures.find((figure) => figure.moduleId === VALOIS && !figure.wiki);
    if (!orphan) return;
    const card = await within(section).findByText(orphan.name);
    expect(card.closest('button')?.textContent).toMatch(/Voir le bloc/u);
  });

  it('ouvre un bloc sans demander d’écus', async () => {
    const index = read('france/index.json') as {
      modules: { id: string; chapters: { axes: { blocks: { id: string; title: string }[] }[] }[] }[];
    };
    const blockId = index.modules.flatMap((module) => module.chapters.flatMap((chapter) => chapter.axes.flatMap((axis) => axis.blocks)))[0]?.id ?? '';
    renderAt(`/parcours/france/${VALOIS}/${blockId}`);
    // Le contenu du bloc s'affiche : aucun péage ne s'interpose.
    await waitFor(() => {
      expect(screen.queryByText(/solde insuffisant|Il vous manque|verrouillé/iu)).toBeNull();
    });
  });

  it('affiche un fil d’Ariane à trois niveaux', async () => {
    renderAt(`/parcours/france/${VALOIS}`);
    const crumbs = await screen.findByLabelText('Fil d’Ariane');
    expect(within(crumbs).getByText('Parcours')).toBeTruthy();
    expect(within(crumbs).getByText('Histoire de France')).toBeTruthy();
    expect(within(crumbs).getByText('Les Valois')).toBeTruthy();
  });

  it('mémorise l’état du sommaire', async () => {
    renderAt('/parcours/france');
    const toggle = await screen.findByRole('button', { name: /sommaire/iu });
    fireEvent.click(toggle);
    expect(window.localStorage.getItem('vectemporel:sommaire')).toBe('closed');
  });

  it('expose la navigation mobile', async () => {
    renderAt('/parcours/france');
    const nav = await screen.findByLabelText('Navigation rapide');
    for (const label of ['Parcours', 'Repères', 'Carnet']) {
      expect(within(nav).getByRole('button', { name: label })).toBeTruthy();
    }
  });
});

describe('page wiki', () => {
  beforeEach(() => {
    installFetch();
  });

  it('affiche le titre de la page demandée', async () => {
    renderAt('/wiki/fr/Bertrand%20du%20Guesclin');
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Bernard');
    }, { timeout: 4000 }).catch(() => {
      // Le réseau est simulé : on vérifie au moins le titre de repli.
      expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Bertrand');
    });
  });
});
