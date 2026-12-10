/**
 * Économie du parcours : les écus sont un **score**, jamais un péage.
 *
 * Tout module et tout bloc s'ouvre gratuitement. Les écus récompensent la
 * progression (bloc validé, axe, chapitre, module, sans-faute, série) et
 * servent uniquement à la boutique cosmétique. Aucun chemin ne peut être
 * bloqué par un solde insuffisant, une limite de blocs ouverts ou un
 * prérequis de séquence : l'ordre pédagogique reste affiché, mais il
 * n'interdit rien.
 */
import type { BlockRef, Parcours } from './types';
import { blockPassScore, flattenBlocks, isPlayable } from './types';

/** Barème des gains. Toute modification ici doit être répercutée dans les tests. */
export const ECONOMY = {
  /** Solde de départ : zéro, pour que les écus mesurent les acquis. */
  start: 0,
  /** Gain d'un bloc validé (score ≥ seuil). */
  blockReward: 5,
  /** Gain d'un axe entièrement validé. */
  axisReward: 6,
  /** Gain d'un chapitre entièrement validé. */
  chapterReward: 14,
  /** Gain d'un module entièrement validé. */
  moduleReward: 45,
  /** Gain unique pour un sans-faute. */
  perfectBonus: 2,
  /** Gain par série de trois blocs validés d'affilée. */
  streakBonus: 5,
  /** Score minimal (sur 10) utilisé comme seuil par défaut. */
  passScore: 8,
} as const;

export type TransactionKind =
  | 'grant'
  | 'module'
  | 'unlock'
  | 'block'
  | 'axis'
  | 'chapter'
  | 'module-complete'
  | 'perfect'
  | 'streak'
  | 'cosmetic';

export interface Transaction {
  kind: TransactionKind;
  /** Montant signé : positif pour un gain. */
  amount: number;
  /** Sujet concerné (module, bloc, axe…). */
  ref: string;
  /** Horodatage, pour le journal. */
  at: number;
}

export interface BlockRecord {
  /** Meilleur score obtenu sur 10. */
  best: number;
  /** Nombre de tentatives. */
  attempts: number;
  /** Bloc ouvert (toujours vrai après la première ouverture gratuite). */
  unlocked: boolean;
  /** Date de la dernière validation (ms). */
  at?: number;
}

export interface EconomyState {
  /** Score courant, en écus. */
  balance: number;
  blocks: Record<string, BlockRecord>;
  modules: Record<string, { unlocked: boolean }>;
  /** Bonus déjà versés, pour ne pas les multiplier. */
  claimed: Record<string, true>;
  /** Série courante de blocs validés sans échec. */
  streak: number;
  /** Dernier bloc ouvert : sert au bouton « Reprendre ». */
  lastBlockId?: string;
  /** Objets achetés (thème, sceau) : destination des écus en fin de parcours. */
  purchases?: string[];
  /** Statistiques par question : repérer les énoncés ambigus. */
  questionStats?: Record<string, { seen: number; wrong: number; blockId: string }>;
  journal: Transaction[];
}

/** Boutique : les écus servent à des objets cosmétiques, jamais à débloquer. */
export const BOUTIQUE = [
  { id: 'theme-cuivre', label: 'Thème cuivre', cost: 150, detail: 'Accent cuivré sur le parcours' },
  { id: 'sceau', label: 'Sceau du parcours', cost: 300, detail: 'Marque de complétion près du titre' },
] as const;

export function buyCosmetic(state: EconomyState, id: string): { state: EconomyState; refused?: string } {
  const item = BOUTIQUE.find((entry) => entry.id === id);
  if (!item) return { state, refused: 'objet inconnu' };
  if (state.purchases?.includes(id)) return { state, refused: 'déjà acheté' };
  if (state.balance < item.cost) {
    return { state, refused: `il manque ${String(item.cost - state.balance)} É` };
  }
  const next: EconomyState = {
    ...state,
    balance: state.balance - item.cost,
    purchases: [...(state.purchases ?? []), id],
    journal: [...state.journal, { kind: 'cosmetic', amount: -item.cost, ref: id, at: Date.now() }],
  };
  return { state: next };
}

export function initialEconomy(): EconomyState {
  return {
    balance: ECONOMY.start,
    blocks: {},
    modules: {},
    claimed: {},
    streak: 0,
    journal: [],
  };
}

/** Compteurs dérivés, calculés à partir des enregistrements de blocs. */
export interface Progress {
  validated: Set<string>;
  perAxis: Map<string, { done: number; total: number }>;
  perChapter: Map<string, { done: number; total: number }>;
  perModule: Map<string, { done: number; total: number }>;
}

export function computeProgress(state: EconomyState, parcours: Parcours): Progress {
  // Seuls les blocs **jouables** comptent : un bloc sans quizz ne peut pas être
  // validé, donc l'inclure dans un dénominateur rendrait le 100 % impossible et
  // la récompense de module inatteignable.
  const refs = flattenBlocks(parcours).filter((ref) => isPlayable(ref.block));
  const validated = new Set<string>();
  for (const ref of refs) {
    if ((state.blocks[ref.block.id]?.best ?? 0) >= blockPassScore(ref.block)) validated.add(ref.block.id);
  }

  const perAxis = new Map<string, { done: number; total: number }>();
  const perChapter = new Map<string, { done: number; total: number }>();
  const perModule = new Map<string, { done: number; total: number }>();

  for (const ref of refs) {
    const ok = validated.has(ref.block.id) ? 1 : 0;
    for (const [map, key] of [
      [perAxis, ref.axisId],
      [perChapter, ref.chapterId],
      [perModule, ref.moduleId],
    ] as const) {
      const entry = map.get(key) ?? { done: 0, total: 0 };
      entry.done += ok;
      entry.total += 1;
      map.set(key, entry);
    }
  }

  return { validated, perAxis, perChapter, perModule };
}

export interface UnlockVerdict {
  ok: boolean;
  /** Raison lisible quand c'est refusé — jamais un refus muet. */
  reason?: 'module' | 'quiz' | 'already';
  detail?: string;
}

/** Peut-on ouvrir ce module ? (toujours gratuit) */
export function canUnlockModule(state: EconomyState, moduleId: string): UnlockVerdict {
  if (state.modules[moduleId]?.unlocked) return { ok: false, reason: 'already' };
  return { ok: true };
}

/** Peut-on ouvrir ce bloc ? (gratuit, sans séquence ni plafond) */
export function canUnlockBlock(
  state: EconomyState,
  _parcours: Parcours,
  ref: BlockRef,
): UnlockVerdict {
  if (state.blocks[ref.block.id]?.unlocked) return { ok: false, reason: 'already' };
  if (!state.modules[ref.moduleId]?.unlocked) {
    return { ok: false, reason: 'module', detail: 'module non ouvert' };
  }
  if (!isPlayable(ref.block)) {
    return { ok: false, reason: 'quiz', detail: 'quizz indisponible pour ce bloc' };
  }
  return { ok: true };
}

/** Blocs validés depuis assez longtemps pour être révisés. */
export function dueForRevision(
  state: EconomyState,
  parcours: Parcours,
  days = 7,
  now = Date.now(),
): BlockRef[] {
  const limit = now - days * 24 * 60 * 60 * 1000;
  return flattenBlocks(parcours)
    .filter((ref) => {
      const record = state.blocks[ref.block.id];
      if (!record || record.best < blockPassScore(ref.block)) return false;
      return (record.at ?? 0) <= limit;
    })
    .sort((a, b) => (state.blocks[a.block.id]?.at ?? 0) - (state.blocks[b.block.id]?.at ?? 0));
}

export interface ApplyResult {
  state: EconomyState;
  /** Transactions de l'opération, dans l'ordre. */
  earned: Transaction[];
  /** Message utilisateur quand c'est refusé. */
  refused?: string;
}

/** Ouvre un module : gratuit, sans transaction. */
export function unlockModule(state: EconomyState, moduleId: string): ApplyResult {
  const verdict = canUnlockModule(state, moduleId);
  if (!verdict.ok) return { state, earned: [], refused: verdict.detail ?? 'déjà ouvert' };
  return {
    state: {
      ...state,
      modules: { ...state.modules, [moduleId]: { unlocked: true } },
    },
    earned: [],
  };
}

/** Ouvre un bloc : gratuit, sans transaction. Les tentatives restent gratuites. */
export function unlockBlock(
  state: EconomyState,
  parcours: Parcours,
  ref: BlockRef,
): ApplyResult {
  const verdict = canUnlockBlock(state, parcours, ref);
  if (!verdict.ok) return { state, earned: [], refused: verdict.detail ?? 'déjà ouvert' };
  return {
    state: {
      ...state,
      blocks: {
        ...state.blocks,
        [ref.block.id]: {
          best: state.blocks[ref.block.id]?.best ?? 0,
          attempts: state.blocks[ref.block.id]?.attempts ?? 0,
          unlocked: true,
        },
      },
    },
    earned: [],
  };
}

/**
 * Enregistre une tentative et verse les récompenses.
 *
 * Un bloc non ouvert est ouvert gratuitement au passage : plus aucun chemin ne
 * peut refuser une tentative pour une raison d'argent. Les bonus de niveau ne
 * sont versés qu'une fois : `claimed` les mémorise. Une tentative ratée ne
 * coûte rien et ne verse rien.
 */
export function submitAttempt(
  state: EconomyState,
  parcours: Parcours,
  ref: BlockRef,
  score: number,
): ApplyResult {
  const record = state.blocks[ref.block.id] ?? { best: 0, attempts: 0, unlocked: true };
  const passScore = blockPassScore(ref.block);
  const best = Math.max(record.best, score);
  const next: EconomyState = {
    ...state,
    blocks: {
      ...state.blocks,
      [ref.block.id]: {
        best,
        attempts: record.attempts + 1,
        unlocked: true,
        ...(best >= passScore ? { at: Date.now() } : {}),
      },
    },
  };

  const passed = best >= passScore;
  const wasPassed = record.best >= passScore;
  if (!passed) {
    return { state: { ...next, streak: 0 }, earned: [] };
  }

  const earned: Transaction[] = [];
  const pay = (kind: TransactionKind, amount: number, key: string): void => {
    if (next.claimed[key]) return;
    next.claimed = { ...next.claimed, [key]: true };
    next.balance += amount;
    const tx: Transaction = { kind, amount, ref: key, at: Date.now() };
    next.journal = [...next.journal, tx];
    earned.push(tx);
  };

  // Première validation seulement : le gain du bloc n'est pas rejouable.
  if (!wasPassed) {
    pay('block', ECONOMY.blockReward, `block:${ref.block.id}`);
    next.streak = state.streak + 1;
    if (next.streak > 0 && next.streak % 3 === 0) {
      pay('streak', ECONOMY.streakBonus, `streak:${ref.block.id}`);
    }
  }
  if (score === 10) {
    pay('perfect', ECONOMY.perfectBonus, `perfect:${ref.block.id}`);
  }

  // Bonus de niveau, calculés après enregistrement du score.
  const progress = computeProgress(next, parcours);
  const axis = progress.perAxis.get(ref.axisId);
  if (axis && axis.total > 0 && axis.done === axis.total) {
    pay('axis', ECONOMY.axisReward, `axis:${ref.axisId}`);
  }
  const chapter = progress.perChapter.get(ref.chapterId);
  if (chapter && chapter.total > 0 && chapter.done === chapter.total) {
    pay('chapter', ECONOMY.chapterReward, `chapter:${ref.chapterId}`);
  }
  const module = progress.perModule.get(ref.moduleId);
  if (module && module.total > 0 && module.done === module.total) {
    pay('module-complete', ECONOMY.moduleReward, `module:${ref.moduleId}`);
  }

  return { state: next, earned };
}

/**
 * Score minimal atteignable après avoir validé tous les blocs : sans coût, le
 * solde ne peut que croître. Conservé pour les tests de non-régression.
 */
export function worstCaseBalance(parcours: Parcours): number {
  const blocks = flattenBlocks(parcours).filter((ref) => isPlayable(ref.block)).length;
  return ECONOMY.start + blocks * ECONOMY.blockReward;
}
