import { describe, expect, it } from 'vitest';
import {
  BOUTIQUE,
  ECONOMY,
  buyCosmetic,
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

describe('économie du parcours : les écus sont un score, pas un péage', () => {
  it('démarre à zéro, sans journal', () => {
    const state = initialEconomy();
    expect(state.balance).toBe(0);
    expect(state.journal).toHaveLength(0);
  });

  it('ouvre un module gratuitement', () => {
    const state = initialEconomy();
    const result = unlockModule(state, 'm1');
    expect(result.refused).toBeUndefined();
    expect(result.state.balance).toBe(0);
    expect(result.state.modules['m1']?.unlocked).toBe(true);
    expect(result.earned).toHaveLength(0);
  });

  it('ouvre un bloc gratuitement, même avec un solde nul', () => {
    const parcours = parcoursFixture();
    let state = unlockModule(initialEconomy(), 'm1').state;
    const result = unlockBlock(state, parcours, ref(parcours, 'b1'));
    expect(result.refused).toBeUndefined();
    expect(result.state.balance).toBe(0);
    expect(result.state.blocks['b1']?.unlocked).toBe(true);
    state = result.state;
    expect(state.balance).toBe(0);
  });

  it('n’impose plus de séquence ni de plafond de blocs ouverts', () => {
    const parcours = parcoursFixture();
    let state = unlockModule(initialEconomy(), 'm1').state;

    // b2 et b3 s'ouvrent sans que b1 soit validé, et sans limite de blocs.
    for (const id of ['b1', 'b2', 'b3']) {
      const verdict = canUnlockBlock(state, parcours, ref(parcours, id));
      expect(verdict.ok).toBe(true);
      state = unlockBlock(state, parcours, ref(parcours, id)).state;
    }
    expect(Object.values(state.blocks).filter((record) => record.unlocked)).toHaveLength(3);
  });

  it('verse la récompense du bloc une seule fois', () => {
    const parcours = parcoursFixture();
    let state = unlockModule(initialEconomy(), 'm1').state;
    state = unlockBlock(state, parcours, ref(parcours, 'b1')).state;

    const first = submitAttempt(state, parcours, ref(parcours, 'b1'), 9);
    expect(first.earned.map((t) => t.kind)).toEqual(['block']);
    expect(first.earned[0]?.amount).toBe(ECONOMY.blockReward);
    expect(first.state.balance).toBe(ECONOMY.blockReward);

    const again = submitAttempt(first.state, parcours, ref(parcours, 'b1'), 9);
    expect(again.earned).toHaveLength(0);
    expect(again.state.balance).toBe(first.state.balance);
  });

  it('ne coûte rien de rater : ni dépense, ni récompense', () => {
    const parcours = parcoursFixture();
    let state = unlockModule(initialEconomy(), 'm1').state;
    state = unlockBlock(state, parcours, ref(parcours, 'b1')).state;
    const failed = submitAttempt(state, parcours, ref(parcours, 'b1'), 3);
    expect(failed.earned).toHaveLength(0);
    expect(failed.state.balance).toBe(0);
    expect(failed.state.blocks['b1']?.attempts).toBe(1);
    expect(failed.state.streak).toBe(0);
  });

  it('ouvre un bloc non ouvert au moment de la tentative, sans refus', () => {
    const parcours = parcoursFixture();
    const state = unlockModule(initialEconomy(), 'm1').state;
    const result = submitAttempt(state, parcours, ref(parcours, 'b1'), 10);
    expect(result.refused).toBeUndefined();
    expect(result.state.blocks['b1']?.unlocked).toBe(true);
    expect(result.state.blocks['b1']?.best).toBe(10);
    expect(result.earned.map((t) => t.kind)).toContain('block');
  });

  it('verse les bonus d’axe, de chapitre et de module une seule fois', () => {
    const parcours = parcoursFixture();
    let state = unlockModule(initialEconomy(), 'm1').state;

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
    expect(state.journal.filter((t) => t.kind === 'perfect')).toHaveLength(1);
    expect(state.balance).toBe(balanceAfter + ECONOMY.perfectBonus);
  });

  it('garde un score positif sur un parcours complet', () => {
    const parcours = parcoursFixture();
    let state = initialEconomy();
    const refs = flattenBlocks(parcours);
    for (const module of parcours.modules) state = unlockModule(state, module.id).state;
    for (const r of refs) {
      state = unlockBlock(state, parcours, r).state;
      state = submitAttempt(state, parcours, r, 8).state;
    }
    expect(state.balance).toBeGreaterThan(0);
    const progress = computeProgress(state, parcours);
    expect(progress.validated.size).toBe(refs.length);
  });

  it('ignore les blocs sans quizz dans la progression', () => {
    const parcours = parcoursFixture();
    // b2 n'a pas de quizz : l'axe ne compte plus qu'un bloc jouable
    const axis = parcours.modules[0]?.chapters[0]?.axes[0];
    if (axis?.blocks[1]) delete axis.blocks[1].quiz;
    let state = unlockModule(initialEconomy(), 'm1').state;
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
    const state = unlockModule(initialEconomy(), 'm1').state;
    const verdict = canUnlockBlock(state, parcours, ref(parcours, 'b1'));
    expect(verdict.reason).toBe('quiz');
  });

  it('ne laisse acheter un cosmétique qu’avec un score suffisant', () => {
    const item = BOUTIQUE[0];
    const rich = { ...initialEconomy(), balance: item.cost };
    const bought = buyCosmetic(rich, item.id);
    expect(bought.refused).toBeUndefined();
    expect(bought.state.balance).toBe(0);
    expect(bought.state.purchases).toContain(item.id);

    const again = buyCosmetic(bought.state, item.id);
    expect(again.refused).toBe('déjà acheté');

    const poor = buyCosmetic(initialEconomy(), item.id);
    expect(poor.refused).toContain('il manque');
  });

  it('garantit un score final positif pour tout parcours linéaire', () => {
    expect(worstCaseBalance(parcoursFixture())).toBeGreaterThan(0);
  });
});
