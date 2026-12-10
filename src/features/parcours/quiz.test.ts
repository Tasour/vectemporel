import { describe, expect, it } from 'vitest';
import { gradeSession, mulberry32, seedFrom, startSession } from './quiz';
import type { Quiz } from './types';

function quizFixture(): Quiz {
  return {
    version: 1,
    questions: Array.from({ length: 10 }, (_, i) => ({
      question: `Question ${String(i)} ?`,
      options: ['bonne', 'faux 1', 'faux 2', 'faux 3'] as [string, string, string, string],
      answer: 0 as const,
      evidence: 'phrase',
      kind: 'date' as const,
    })),
  };
}

describe('quizz', () => {
  it('mélange de façon déterministe pour une même graine', () => {
    const a = startSession(quizFixture(), 'bloc', 1);
    const b = startSession(quizFixture(), 'bloc', 1);
    expect(a.questions.map((q) => q.question)).toEqual(b.questions.map((q) => q.question));
    expect(a.questions.map((q) => q.options)).toEqual(b.questions.map((q) => q.options));
  });

  it('change l’ordre entre deux tentatives', () => {
    const a = startSession(quizFixture(), 'bloc', 1);
    const b = startSession(quizFixture(), 'bloc', 2);
    expect(a.questions.map((q) => q.question)).not.toEqual(b.questions.map((q) => q.question));
  });

  it('conserve la bonne réponse après mélange des options', () => {
    const session = startSession(quizFixture(), 'bloc', 3);
    for (const question of session.questions) {
      expect(question.options[question.correct]).toBe('bonne');
    }
  });

  it('conserve l’explication de chaque option après mélange', () => {
    const quiz = quizFixture();
    quiz.questions = quiz.questions.map((question) => ({
      ...question,
      why: {
        bonne: 'La bonne réponse, expliquée.',
        'faux 1': 'Un leurre, expliqué.',
        'faux 2': 'Un autre leurre.',
        'faux 3': 'Un dernier leurre.',
      },
    }));
    const session = startSession(quiz, 'bloc', 7);
    for (const question of session.questions) {
      for (const option of question.options) {
        expect(question.why?.[option]).toBeTruthy();
      }
    }
  });

  it('note 10/10 quand tout est juste', () => {
    const session = startSession(quizFixture(), 'bloc', 1);
    const answers = session.questions.map((q) => q.correct);
    expect(gradeSession(session, answers).score).toBe(10);
    expect(gradeSession(session, answers).wrong).toHaveLength(0);
  });

  it('note 0 quand rien n’est répondu, et liste les erreurs', () => {
    const session = startSession(quizFixture(), 'bloc', 1);
    const result = gradeSession(session, session.questions.map(() => null));
    expect(result.score).toBe(0);
    expect(result.wrong).toHaveLength(10);
  });

  it('une bonne réponse sur dix donne 1/10', () => {
    const session = startSession(quizFixture(), 'bloc', 1);
    const answers = session.questions.map((q, i) => (i === 4 ? q.correct : null));
    expect(gradeSession(session, answers).score).toBe(1);
  });

  it('produit des nombres reproductibles', () => {
    const r1 = mulberry32(seedFrom('abc'));
    const r2 = mulberry32(seedFrom('abc'));
    expect([r1(), r1(), r1()]).toEqual([r2(), r2(), r2()]);
  });
});
