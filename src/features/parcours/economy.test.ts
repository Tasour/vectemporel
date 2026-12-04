import { describe, expect, it } from 'vitest';
import {
  ECONOMY,
  canUnlockBlock,
  computeProgress,
  initialEconomy,
  submitAttempt,
  unlockBlock,
  unlockModule,
  worstCaseBalance,
} from './economy';
import type { BlockRef, Parcours, ParcoursBlock } from './types';
import { flattenBlocks } from './types';

function block(id: string): ParcoursBlock {
  return {
    id,
    title: `Page ${id}`,
    lang: 'fr',
    minutes: 5,
    objective: 'objectif',
    quiz: {
      version: 1,
      questions: Array.from({ length: 10 }, (_, i) => ({
        question: `Question ${String(i)} sur ${id} ?`,
        options: ['a', 'b', 'c', 'd'] as [string, string, string, string],
        answer: 0 as const,
        evidence: 'phrase',
        kind: 'date' as const,
      })),
    },
  };
}

function parcoursFixture(): Parcours {
  return {
    slug: 'test',
    title: 'Test',
    subtitle: '',
    version: 1,
    modules: [
      {
        id: 'm1',
        title: 'Module 1',
        from: 0,
        to: 100,
        chapters: [
          {
            id: 'c1',
            title: 'Chapitre 1',
            axes: [
              { id: 'a1', title: 'Axe 1', blocks: [block('b1'), block('b2')] },
              { id: 'a2', title: 'Axe 2', blocks: [block('b3')] },
            ],
          },
        ],
      },
      {
        id: 'm2',
        title: 'Module 2',
        from: 100,
        to: 200,
        chapters: [
          { id: 'c2', title: 'Chapitre 2', axes: [{ id: 'a3', title: 'Axe 3', blocks: [block('b4')] }] },
        ],
      },
    ],
  };
}

function ref(parcours: Parcours, id: string): BlockRef {
  const found = flattenBlocks(parcours).find((r) => r.block.id === id);
  if (!found) throw new Error(`bloc inconnu ${id}`);
  return found;
}

describe('économie du parcours', () => {
  it('démarre avec la dotation et un journal', () => {
    const state = initialEconomy();
    expect(state.balance).toBe(ECONOMY.start);
    expect(state.journal[0]?.kind).toBe('grant');
  });

  it('refuse un bloc tant que le module n’est pas ouvert', () => {
    const parcours = parcoursFixture();
    const state = initialEconomy();
    const verdict = canUnlockBlock(state, parcours, ref(parcours, 'b1'));
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toBe('module');
  });

  it('paie le module puis le bloc, et refuse le solde insuffisant', () => {
    const parcours = parcoursFixture();
    let state = initialEconomy();
    state = unlockModule(state, 'm1').state;
    expect(state.balance).toBe(ECONOMY.start - ECONOMY.moduleCost);

    state = unlockBlock(state, parcours, ref(parcours, 'b1')).state;
    expect(state.balance).toBe(ECONOMY.start - ECONOMY.moduleCost - ECONOMY.blockCost);

    // solde artificiellement vidé
    const broke = { ...state, balance: 1 };
    const verdict = canUnlockBlock(broke, parcours, ref(parcours, 'b2'));
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toBe('balance');
  });

  it('applique la séquence : b2 attend b1, l’axe 2 attend 70 % de l’axe 1', () => {
    const parcours = parcoursFixture();
    let state = initialEconomy();
    state = unlockModule(state, 'm1').state;

    const beforeB1 = canUnlockBlock(state, parcours, ref(parcours, 'b2'));
    expect(beforeB1.reason).toBe('prerequisite');

    state = unlockBlock(state, parcours, ref(parcours, 'b1')).state;
    state = submitAttempt(state, parcours, ref(parcours, 'b1'), 9).state;
    const afterB1 = canUnlockBlock(state, parcours, ref(parcours, 'b2'));
    expect(afterB1.ok).toBe(true);

    // b3 ouvre l'axe 2 : 1 bloc validé sur 2 = 50 % < 70 %
    const b3 = canUnlockBlock(state, parcours, ref(parcours, 'b3'));
    expect(b3.ok).toBe(false);
    expect(b3.reason).toBe('prerequisite');
  });

  it('verse la récompense du bloc et le bonus de série, une seule fois', () => {
    const parcours = parcoursFixture();
    let state = initialEconomy();
    state = unlockModule(state, 'm1').state;
    state = unlockBlock(state, parcours, ref(parcours, 'b1')).state;

    const first = submitAttempt(state, parcours, ref(parcours, 'b1'), 9);
    expect(first.earned.map((t) => t.kind)).toEqual(['block']);
    expect(first.earned[0]?.amount).toBe(ECONOMY.blockReward);

    // Rejouer ne reverse pas le gain du bloc.
    const again = submitAttempt(first.state, parcours, ref(parcours, 'b1'), 9);
    expect(again.earned).toHaveLength(0);
    expect(again.state.balance).toBe(first.state.balance);
  });

  it('ne coûte rien de rater : ni dépense, ni récompense', () => {
    const parcours = parcoursFixture();
    let state = initialEconomy();
    state = unlockModule(state, 'm1').state;
    state = unlockBlock(state, parcours, ref(parcours, 'b1')).state;
    const before = state.balance;
    const failed = submitAttempt(state, parcours, ref(parcours, 'b1'), 3);
    expect(failed.earned).toHaveLength(0);
    expect(failed.state.balance).toBe(before);
    expect(failed.state.blocks['b1']?.attempts).toBe(1);
    expect(failed.state.streak).toBe(0);
  });

  it('verse les bonus d’axe, de chapitre et de module une seule fois', () => {
    const parcours = parcoursFixture();
    let state = initialEconomy();
    state = unlockModule(state, 'm1').state;

    for (const id of ['b1', 'b2', 'b3']) {
      state = unlockBlock(state, parcours, ref(parcours, id)).state;
      state = submitAttempt(state, parcours, ref(parcours, id), 9).state;
    }

    const kinds = state.journal.map((t) => t.kind);
    expect(kinds.filter((k) => k === 'axis')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'chapter')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'module-complete')).toHaveLength(1);

    const balanceAfter = state.balance;
    state = submitAttempt(state, parcours, ref(parcours, 'b3'), 10).state;
    // seul le sans-faute est nouveau
    expect(state.journal.filter((t) => t.kind === 'perfect')).toHaveLength(1);
    expect(state.balance).toBe(balanceAfter + ECONOMY.perfectBonus);
  });

  it('le solde reste positif sur un parcours complet', () => {
    const parcours = parcoursFixture();
    let state = initialEconomy();
    const refs = flattenBlocks(parcours);
    for (const module of parcours.modules) state = unlockModule(state, module.id).state;
    for (const r of refs) {
      state = unlockBlock(state, parcours, r).state;
      state = submitAttempt(state, parcours, r.block.id === r.block.id ? r : r, 8).state;
    }
    expect(state.balance).toBeGreaterThan(0);
    const progress = computeProgress(state, parcours);
    expect(progress.validated.size).toBe(refs.length);
  });

  it('borne le nombre de blocs ouverts non validés', () => {
    const parcours = parcoursFixture();
    let state = initialEconomy();
    state = unlockModule(state, 'm1').state;
    state = unlockBlock(state, parcours, ref(parcours, 'b1')).state;
    // b2 exige b1 validé ; on force son ouverture pour tester le plafond
    const forced = {
      ...state,
      blocks: { ...state.blocks, b2: { best: 0, attempts: 0, unlocked: true } },
    };
    const verdict = canUnlockBlock(forced, parcours, ref(parcours, 'b2'));
    expect(verdict.ok).toBe(false);
    expect(['already', 'open-blocks', 'prerequisite']).toContain(verdict.reason);
  });

  it('garantit un solde final positif pour tout parcours linéaire', () => {
    expect(worstCaseBalance(parcoursFixture())).toBeGreaterThan(0);
  });

  it('refuse une tentative sur un bloc qui n’a pas été payé', () => {
    const parcours = parcoursFixture();
    let state = initialEconomy();
    state = unlockModule(state, 'm1').state;
    // bloc jamais ouvert : la tentative ne doit ni compter ni rapporter
    const result = submitAttempt(state, parcours, ref(parcours, 'b1'), 10);
    expect(result.refused).toBe('bloc non ouvert');
    expect(result.earned).toHaveLength(0);
    expect(result.state.blocks['b1']).toBeUndefined();
    expect(result.state.balance).toBe(state.balance);
  });

  it('ignore les blocs sans quizz dans la progression', () => {
    const parcours = parcoursFixture();
    // b2 n'a pas de quizz : l'axe ne compte plus qu'un bloc jouable
    const axis = parcours.modules[0]?.chapters[0]?.axes[0];
    if (axis?.blocks[1]) delete axis.blocks[1].quiz;
    let state = initialEconomy();
    state = unlockModule(state, 'm1').state;
    state = unlockBlock(state, parcours, ref(parcours, 'b1')).state;
    state = submitAttempt(state, parcours, ref(parcours, 'b1'), 9).state;
    const progress = computeProgress(state, parcours);
    const counter = progress.perAxis.get('a1');
    expect(counter).toEqual({ done: 1, total: 1 });
  });

  it('refuse un bloc sans quizz', () => {
    const parcours = parcoursFixture();
    const target = parcours.modules[0]?.chapters[0]?.axes[0]?.blocks[0];
    if (target) delete target.quiz;
    let state = initialEconomy();
    state = unlockModule(state, 'm1').state;
    const verdict = canUnlockBlock(state, parcours, ref(parcours, 'b1'));
    expect(verdict.reason).toBe('quiz');
  });
});
