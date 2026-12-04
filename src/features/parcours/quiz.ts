/**
 * Déroulement d'un quizz : mélange déterministe, correction, score.
 *
 * Le mélange dépend d'une graine (`bloc + tentative`), donc
 * - deux tentatives du même bloc ne posent pas les questions dans le même ordre ;
 * - une tentative reste reproductible (utile pour les tests et le débriefing).
 */
import type { Quiz, QuizQuestion } from './types';

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Graine stable à partir d'une chaîne. */
export function seedFrom(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const a = out[i] as T;
    const b = out[j] as T;
    out[i] = b;
    out[j] = a;
  }
  return out;
}

/** Une question telle qu'elle est posée : options mélangées, bonne réponse mémorisée. */
export interface SessionQuestion extends QuizQuestion {
  /** Position de la bonne réponse après mélange. */
  correct: 0 | 1 | 2 | 3;
}

export interface QuizSession {
  questions: SessionQuestion[];
  seed: number;
}

/** Prépare une tentative : ordre des questions et des options mélangés. */
export function startSession(quiz: Quiz, blockId: string, attempt: number): QuizSession {
  const seed = seedFrom(`${blockId}:${String(attempt)}`);
  const random = mulberry32(seed);
  const questions = shuffle(quiz.questions, random).map((q) => {
    const indexed = q.options.map((text, index) => ({ text, index }));
    const mixed = shuffle(indexed, random);
    const correct = mixed.findIndex((option) => option.index === q.answer);
    return {
      ...q,
      options: mixed.map((option) => option.text) as [string, string, string, string],
      correct: (correct < 0 ? 0 : correct) as 0 | 1 | 2 | 3,
    };
  });
  return { questions, seed };
}

/** Score sur 10 : une réponse fausse ou absente ne rapporte rien. */
export function gradeSession(
  session: QuizSession,
  answers: readonly (number | null)[],
): { score: number; wrong: number[] } {
  const wrong: number[] = [];
  let score = 0;
  session.questions.forEach((question, index) => {
    if (answers[index] === question.correct) score += 1;
    else wrong.push(index);
  });
  return { score, wrong };
}
