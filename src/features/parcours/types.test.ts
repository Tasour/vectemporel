import { describe, expect, it } from 'vitest';
import { flattenBlocks, isQuizComplete, parcoursStats, validateParcours } from './types';
import type { Parcours, ParcoursBlock } from './types';

function block(id: string, withQuiz = true): ParcoursBlock {
  return {
    id,
    title: `Page ${id}`,
    lang: 'fr',
    minutes: 5,
    objective: 'objectif',
    ...(withQuiz
      ? {
        quiz: {
          version: 1,
          questions: Array.from({ length: 10 }, (_, i) => ({
            question: `Question ${String(i)} ?`,
            options: ['a', 'b', 'c', 'd'] as [string, string, string, string],
            answer: 0 as const,
            evidence: 'phrase',
            kind: 'date' as const,
          })),
        },
      }
      : {}),
  };
}

function fixture(): Parcours {
  return {
    slug: 'france',
    title: 'Histoire de France',
    subtitle: '',
    version: 1,
    modules: [
      {
        id: 'm1',
        title: 'Module',
        from: -50,
        to: 500,
        chapters: [
          { id: 'c1', title: 'Chapitre', axes: [{ id: 'a1', title: 'Axe', blocks: [block('b1'), block('b2', false)] }] },
        ],
      },
    ],
  };
}

describe('modèle de parcours', () => {
  it('aplatit les blocs avec leur chemin', () => {
    const refs = flattenBlocks(fixture());
    expect(refs).toHaveLength(2);
    expect(refs[0]?.moduleId).toBe('m1');
    expect(refs[0]?.index).toBe(0);
    expect(refs[1]?.index).toBe(1);
  });

  it('compte les blocs jouables et liste ceux sans quizz', () => {
    const stats = parcoursStats(fixture());
    expect(stats.blocks).toBe(2);
    expect(stats.playable).toBe(1);
    expect(stats.withoutQuiz).toEqual(['b2']);
    expect(stats.minutes).toBe(10);
  });

  it('reconnaît un quizz complet et refuse un quizz partiel', () => {
    expect(isQuizComplete(block('x').quiz)).toBe(true);
    const partial = { version: 1, questions: [] };
    expect(isQuizComplete(partial as unknown as ParcoursBlock['quiz'])).toBe(false);
    expect(isQuizComplete(undefined)).toBe(false);
  });

  it('accepte un parcours cohérent', () => {
    expect(validateParcours(fixture())).toEqual([]);
  });

  it('signale les identifiants dupliqués et les blocs dupliqués', () => {
    const parcours = fixture();
    const axis = parcours.modules[0]?.chapters[0]?.axes[0];
    if (axis) axis.blocks.push(block('b1'));
    const problems = validateParcours(parcours);
    expect(problems.some((p) => p.includes('bloc dupliqué'))).toBe(true);
  });

  it('signale un quizz incomplet et une durée absente', () => {
    const parcours = fixture();
    const target = parcours.modules[0]?.chapters[0]?.axes[0]?.blocks[0];
    if (target) {
      target.quiz = { version: 1, questions: [] };
      target.minutes = 0;
    }
    const problems = validateParcours(parcours);
    expect(problems.some((p) => p.includes('quizz incomplet'))).toBe(true);
    expect(problems.some((p) => p.includes('durée invalide'))).toBe(true);
  });

  it('refuse un slug invalide', () => {
    const parcours = fixture();
    parcours.slug = 'Histoire de France';
    expect(validateParcours(parcours).some((p) => p.includes('slug invalide'))).toBe(true);
  });
});
