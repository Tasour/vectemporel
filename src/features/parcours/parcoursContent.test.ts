/**
 * Invariants de contenu : le socle du parcours.
 *
 * Ces tests lisent ce qui est réellement publié (`public/parcours`) et non ce
 * qu'on croit avoir publié. Ils couvrent les 204 blocs des cinq parcours, les
 * 41 modules de recommandations et les 843 figures : si un fichier manque, si
 * une question perd sa preuve ou si une note est inventée, le test tombe.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.join(process.cwd(), 'public', 'parcours');
const readJson = (file: string): unknown => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));

/** Comparaison littérale : apostrophes et espaces typographiques neutralisés. */
const norm = (value: string): string => value
  .normalize('NFC')
  .replace(/[’‘´]/gu, "'")
  .replace(/[–—−]/gu, '-')
  .replace(/\u00a0/gu, ' ')
  .replace(/\s+/gu, ' ')
  .trim()
  .toLowerCase();

/** Volumes attendus : une baisse est une régression, on la voit tout de suite. */
const EXPECTED = {
  france: { blocks: 112, questions: 1110, modules: 10 },
  cambodge: { blocks: 30, questions: 290, modules: 9 },
  laos: { blocks: 19, questions: 170, modules: 6 },
  vietnam: { blocks: 25, questions: 240, modules: 8 },
  thailande: { blocks: 18, questions: 155, modules: 8 },
} as const;

type Slug = keyof typeof EXPECTED;
const SLUGS = Object.keys(EXPECTED) as Slug[];

interface QuizQuestion {
  question: string;
  options: string[];
  answer: number;
  evidence: string;
  kind: string;
  why?: Record<string, string>;
  figure?: { name: string; role: string };
}

interface Quiz {
  version: number;
  questions: QuizQuestion[];
}

interface Block {
  id: string;
  title: string;
  quizFile?: string;
  figureException?: string;
}

interface ParcoursManifest {
  slug: string;
  version: number;
  modules: { id: string; title: string; from: number; to: number; chapters: { axes: { blocks: Block[] }[] }[] }[];
  stats: { blocks: number; playable: number };
}

function manifest(slug: Slug): ParcoursManifest {
  return readJson(`${slug}/index.json`) as ParcoursManifest;
}

/** Les quizz sont nommés d'après l'axe et le bloc : `quizFile` fait foi. */
function quizOf(slug: Slug, block: Block): Quiz {
  return readJson(`${slug}/quiz/${block.quizFile ?? `${block.id}.json`}`) as Quiz;
}

function blocksOf(slug: Slug): Block[] {
  return manifest(slug).modules.flatMap((module) => module.chapters.flatMap((chapter) => chapter.axes.flatMap((axis) => axis.blocks)));
}

describe('catalogue des parcours', () => {
  it('publie exactement cinq parcours', () => {
    const index = readJson('index.json') as { count: number; parcours: { slug: string }[] };
    expect(index.count).toBe(SLUGS.length);
    expect(index.parcours.map((entry) => entry.slug).sort()).toEqual([...SLUGS].sort());
  });

  it('déclare un manifeste et un fichier de figures par parcours', () => {
    for (const slug of SLUGS) {
      expect(existsSync(path.join(ROOT, slug, 'index.json')), `${slug} : manifeste`).toBe(true);
      expect(existsSync(path.join(ROOT, slug, 'figures.json')), `${slug} : figures`).toBe(true);
    }
  });

  it('conserve les volumes annoncés', () => {
    for (const slug of SLUGS) {
      const parcours = manifest(slug);
      const expected = EXPECTED[slug];
      expect(parcours.stats.blocks, `${slug} blocs`).toBe(expected.blocks);
      expect(parcours.stats.playable, `${slug} blocs jouables`).toBe(expected.blocks);
      expect(parcours.modules.length, `${slug} modules`).toBe(expected.modules);
      expect(parcours.version, `${slug} version`).toBe(3);
    }
  });
});

describe('quizz publiés', () => {
  it('ne laisse aucun bloc sans quizz', () => {
    for (const slug of SLUGS) {
      for (const block of blocksOf(slug)) {
        expect(block.quizFile, `${slug}/${block.id} : quizFile`).toBeTruthy();
        expect(existsSync(path.join(ROOT, slug, 'quiz', block.quizFile ?? '')), `${slug}/${block.id} : fichier`).toBe(true);
      }
    }
  });

  it('totalise le nombre de questions attendu', () => {
    for (const slug of SLUGS) {
      const total = blocksOf(slug).reduce((sum, block) => {
        const quiz = quizOf(slug, block);
        return sum + quiz.questions.length;
      }, 0);
      expect(total, `${slug} questions`).toBe(EXPECTED[slug].questions);
    }
  });

  it('respecte le contrat de chaque question', () => {
    for (const slug of SLUGS) {
      for (const block of blocksOf(slug)) {
        const quiz = quizOf(slug, block);
        const label = `${slug}/${block.id}`;
        expect(quiz.version, `${label} version`).toBe(3);
        expect([5, 10], `${label} nombre de questions`).toContain(quiz.questions.length);

        quiz.questions.forEach((question, index) => {
          const at = `${label} Q${String(index + 1)}`;
          expect(question.options.length, `${at} options`).toBe(4);
          expect(new Set(question.options).size, `${at} options distinctes`).toBe(4);
          expect(question.answer, `${at} réponse`).toBeGreaterThanOrEqual(0);
          expect(question.answer, `${at} réponse`).toBeLessThan(4);
          expect(question.question.trim().length, `${at} énoncé`).toBeGreaterThan(8);
          expect(question.question.trim().endsWith('?'), `${at} point d'interrogation`).toBe(true);
          expect(question.evidence.trim().length, `${at} preuve`).toBeGreaterThanOrEqual(20);
          expect(question.why, `${at} explications`).toBeTruthy();
          expect(Object.keys(question.why ?? {}).length, `${at} 4 explications`).toBe(4);
          for (const option of question.options) {
            expect(question.why?.[option], `${at} explication de « ${option} »`).toBeTruthy();
          }
        });
      }
    }
  });

  it('ne laisse ni wikitexte ni bibliographie dans les énoncés et preuves', () => {
    const residues = [/\[\[/u, /\]\]/u, /\{\{/u, /<ref/iu, /modifier/iu];
    const biblio = [/\bParis\s*,?\s*[A-ZÉÈ][a-zéèêàâç]+\s*,\s*\d{4}/u, /\béd\.\s*\d{4}/iu, /\bISBN\b/u];
    for (const slug of SLUGS) {
      for (const block of blocksOf(slug)) {
        const quiz = quizOf(slug, block);
        quiz.questions.forEach((question, index) => {
          const text = `${question.question} ${question.evidence} ${question.options.join(' ')}`;
          for (const pattern of residues) {
            expect(pattern.test(text), `${slug}/${block.id} Q${String(index + 1)} : ${String(pattern)}`).toBe(false);
          }
          for (const pattern of biblio) {
            expect(pattern.test(question.evidence), `${slug}/${block.id} Q${String(index + 1)} : bibliographie`).toBe(false);
          }
        });
      }
    }
  });

  it('plafonne les questions temporelles à trois par bloc', () => {
    const temporal = /^(en quelle année|quand |à quelle date|à quelle période|depuis quand)/iu;
    for (const slug of SLUGS) {
      for (const block of blocksOf(slug)) {
        const quiz = quizOf(slug, block);
        const count = quiz.questions.filter((question) => question.kind === 'date' || temporal.test(question.question)).length;
        expect(count, `${slug}/${block.id} : ${String(count)} questions de dates`).toBeLessThanOrEqual(3);
      }
    }
  });
});

describe('figures emblématiques', () => {
  it('donne une à cinq figures par bloc, ou une exception motivée', () => {
    for (const slug of SLUGS) {
      for (const block of blocksOf(slug)) {
        const quiz = quizOf(slug, block);
        const figures = quiz.questions.filter((question) => question.figure);
        if (block.figureException) {
          expect(block.figureException.trim().length, `${slug}/${block.id} : exception motivée`).toBeGreaterThan(20);
          continue;
        }
        expect(figures.length, `${slug}/${block.id} : figures`).toBeGreaterThanOrEqual(1);
        expect(figures.length, `${slug}/${block.id} : maximum`).toBeLessThanOrEqual(5);
      }
    }
  });

  it('appuie chaque figure sur une preuve littérale', () => {
    for (const slug of SLUGS) {
      for (const block of blocksOf(slug)) {
        const quiz = quizOf(slug, block);
        for (const question of quiz.questions) {
          if (!question.figure) continue;
          expect(norm(question.evidence), `${slug}/${block.id} : nom dans la preuve`)
            .toContain(norm(question.figure.name));
        }
      }
    }
  });

  it('publie un index de figures cohérent', () => {
    for (const slug of SLUGS) {
      const data = readJson(`${slug}/figures.json`) as {
        count: number;
        figures: { name: string; role: string; moduleId: string; blockId: string; wiki?: { lang: string; title: string } }[];
      };
      expect(data.count, `${slug} : compte`).toBe(data.figures.length);
      expect(data.count, `${slug} : non vide`).toBeGreaterThan(0);
      expect(new Set(data.figures.map((figure) => figure.name)).size, `${slug} : noms uniques`).toBe(data.count);

      const moduleIds = new Set(manifest(slug).modules.map((module) => module.id));
      for (const figure of data.figures) {
        expect(moduleIds.has(figure.moduleId), `${slug}/${figure.name} : module`).toBe(true);
        if (figure.wiki) {
          expect(['fr', 'en'], `${slug}/${figure.name} : langue`).toContain(figure.wiki.lang);
          expect(figure.wiki.title.trim().length, `${slug}/${figure.name} : titre`).toBeGreaterThan(0);
        }
      }

      const linked = data.figures.filter((figure) => figure.wiki).length;
      expect(linked / data.count, `${slug} : part reliée à Wikipédia`).toBeGreaterThanOrEqual(0.6);
    }
  });
});

describe('repères et œuvres', () => {
  const moduleIds = (slug: Slug): string[] => manifest(slug).modules.map((module) => module.id);

  it('couvre chaque module', () => {
    for (const slug of SLUGS) {
      for (const id of moduleIds(slug)) {
        expect(existsSync(path.join(ROOT, slug, 'further', `${id}.json`)), `${slug}/${id} : fichier`).toBe(true);
      }
    }
  });

  it('borne les sélections à dix films et dix livres', () => {
    let modules = 0;
    for (const slug of SLUGS) {
      for (const id of moduleIds(slug)) {
        const data = readJson(`${slug}/further/${id}.json`) as {
          moduleId: string;
          periode: [number, number];
          films: unknown[];
          livres: unknown[];
          methode: string;
        };
        modules += 1;
        expect(data.moduleId, `${slug}/${id} : identifiant`).toBe(id);
        expect(data.periode.length, `${slug}/${id} : période`).toBe(2);
        expect(data.films.length, `${slug}/${id} : films`).toBeLessThanOrEqual(10);
        expect(data.livres.length, `${slug}/${id} : livres`).toBeLessThanOrEqual(10);
        expect(data.methode.length, `${slug}/${id} : méthode affichée`).toBeGreaterThan(20);
      }
    }
    expect(modules, 'modules couverts').toBe(41);
  });

  it('donne à chaque œuvre au moins un lien réel', () => {
    for (const slug of SLUGS) {
      for (const id of moduleIds(slug)) {
        const data = readJson(`${slug}/further/${id}.json`) as {
          films: { titre: string; wiki?: unknown; wikidata?: string | null; publicDetail?: { url: string } | null }[];
          livres: { titre: string; url?: string | null; wiki?: unknown }[];
        };
        for (const film of data.films) {
          const hasLink = Boolean(film.wiki) || Boolean(film.wikidata) || Boolean(film.publicDetail?.url);
          expect(hasLink, `${slug}/${id} : film « ${film.titre} » sans lien`).toBe(true);
        }
        for (const book of data.livres) {
          const hasLink = Boolean(book.url) || Boolean(book.wiki);
          expect(hasLink, `${slug}/${id} : livre « ${book.titre} » sans lien`).toBe(true);
        }
      }
    }
  });

  it("n'invente pas d'indice pour un livre sans note", () => {
    for (const slug of SLUGS) {
      for (const id of moduleIds(slug)) {
        const data = readJson(`${slug}/further/${id}.json`) as {
          livres: { titre: string; score: number | null; note: number | null }[];
        };
        for (const book of data.livres) {
          if (book.note === null) {
            expect(book.score, `${slug}/${id} : « ${book.titre} » sans note mais noté`).toBeNull();
          } else {
            expect(book.score, `${slug}/${id} : « ${book.titre} » note recopiée`).toBe(book.note);
          }
        }
      }
    }
  });

  it('publie des liens externes explicites', () => {
    for (const slug of SLUGS) {
      for (const id of moduleIds(slug)) {
        const data = readJson(`${slug}/further/${id}.json`) as {
          films: { publicDetail?: { url: string; source: string } | null }[];
        };
        for (const film of data.films) {
          if (!film.publicDetail) continue;
          expect(film.publicDetail.url).toContain('allocine.fr');
          expect(film.publicDetail.source).toBe('AlloCiné');
        }
      }
    }
  });
});
