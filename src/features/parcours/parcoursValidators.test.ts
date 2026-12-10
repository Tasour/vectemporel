/**
 * Les validateurs deviennent des tests.
 *
 * Un contenu peut passer nos invariants TypeScript et échouer au validateur
 * (preuve absente de l'article, leurre dans la preuve, note inventée). On les
 * exécute donc ici : si l'un régresse, la suite tombe avec lui.
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();

function run(args: string[]): { code: number | null; out: string } {
  const result = spawnSync('node', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  return { code: result.status, out: result.stdout + result.stderr };
}

describe('validateurs de curation', () => {
  for (const slug of ['france', 'cambodge', 'laos', 'vietnam', 'thailande']) {
    it(`publie tous les quizz de ${slug} sans échec`, () => {
      const { code, out } = run(['scripts/validate-curation.mjs', `content/parcours/${slug}.json`]);
      expect(out).not.toMatch(/✗/u);
      expect(code, out.slice(-800)).toBe(0);
      expect(out).toMatch(/0 échecs/u);
    }, 300_000);
  }
});

describe('porte de vérification du parcours', () => {
  it('accepte les cinq parcours', () => {
    const { code, out } = run(['scripts/check-parcours.mjs']);
    expect(out).toMatch(/tous les parcours passent/u);
    expect(code, out.slice(-800)).toBe(0);
  }, 600_000);
});
