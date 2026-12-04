/**
 * Économie du parcours : une seule monnaie, des règles vérifiables.
 *
 * Règle d'or : **valider un bloc rapporte toujours plus que le débloquer**.
 * Le solde ne peut donc pas se coincer tant que la progression pédagogique
 * avance. Trois garde-fous rendent la preuve possible :
 *
 * 1. on ne paie qu'une fois par bloc, les tentatives sont illimitées et gratuites ;
 * 2. au plus deux blocs peuvent être « ouverts sans être validés » à la fois ;
 * 3. un bloc ne s'ouvre qu'après le précédent de son axe, et un axe qu'après
 *    les 70 % de l'axe précédent du même chapitre.
 */
import type { BlockRef, Parcours } from './types';
import { blockPassScore, flattenBlocks, isPlayable } from './types';

/** Barème. Toute modification ici doit être répercutée dans la simulation. */
export const ECONOMY = {
  /** Dotation de départ : un module moyen et tous ses blocs. */
  start: 250,
  /** Prix d'ouverture d'un module (une période). */
  moduleCost: 60,
  /** Prix d'ouverture d'un bloc. */
  blockCost: 4,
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
  /** Score minimal (sur 10) pour valider un bloc. */
  passScore: 8,
  /** Blocs ouverts non validés simultanément. */
  maxOpenBlocks: 2,
  /** Part d'un axe requise pour ouvrir le suivant (0–1). */
  axisGate: 0.7,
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
  /** Montant signé : négatif pour une dépense. */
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
  /** Bloc payé. */
  unlocked: boolean;
  /** Date de la dernière validation (ms). */
  at?: number;
}

export interface EconomyState {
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

/** Boutique : les écus servent enfin à quelque chose. */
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
    journal: [{ kind: 'grant', amount: ECONOMY.start, ref: 'dotation', at: Date.now() }],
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
  reason?: 'module' | 'prerequisite' | 'balance' | 'open-blocks' | 'quiz' | 'already';
  detail?: string;
}

/** Le bloc a-t-il des voisins validés qui autorisent son ouverture ? */
export function prerequisitesMet(
  state: EconomyState,
  parcours: Parcours,
  ref: BlockRef,
): UnlockVerdict {
  const progress = computeProgress(state, parcours);
  const module = parcours.modules.find((m) => m.id === ref.moduleId);
  if (!module) return { ok: false, reason: 'module', detail: 'module inconnu' };

  // Séquence interne à l'axe : chaque bloc attend le précédent.
  if (ref.index > 0) {
    const axis = module.chapters
      .flatMap((c) => c.axes)
      .find((a) => a.id === ref.axisId);
    const prevBlock = axis?.blocks[ref.index - 1];
    if (!prevBlock) return { ok: false, reason: 'prerequisite', detail: 'axe introuvable' };
    if (!progress.validated.has(prevBlock.id)) {
      return { ok: false, reason: 'prerequisite', detail: `valider « ${prevBlock.title} » d’abord` };
    }
    return { ok: true };
  }

  // Premier bloc d'un axe : l'axe précédent du chapitre doit être avancé.
  let previousAxisId: string | null = null;
  for (const chapter of module.chapters) {
    for (let i = 0; i < chapter.axes.length; i += 1) {
      const axis = chapter.axes[i];
      if (!axis) continue;
      if (axis.id === ref.axisId) {
        if (i > 0) previousAxisId = chapter.axes[i - 1]?.id ?? null;
        break;
      }
    }
    if (previousAxisId) break;
  }
  if (previousAxisId) {
    const counter = progress.perAxis.get(previousAxisId);
    if (counter && counter.total > 0 && counter.done / counter.total < ECONOMY.axisGate) {
      return {
        ok: false,
        reason: 'prerequisite',
        detail: `terminer l’axe précédent à ${String(Math.round(ECONOMY.axisGate * 100))} %`,
      };
    }
  }
  return { ok: true };
}

/** Peut-on payer l'ouverture de ce module ? */
export function canUnlockModule(state: EconomyState, moduleId: string): UnlockVerdict {
  if (state.modules[moduleId]?.unlocked) return { ok: false, reason: 'already' };
  if (state.balance < ECONOMY.moduleCost) {
    return { ok: false, reason: 'balance', detail: `il manque ${String(ECONOMY.moduleCost - state.balance)} É` };
  }
  return { ok: true };
}

/** Peut-on ouvrir ce bloc (module payé, séquence, solde, deux blocs max) ? */
export function canUnlockBlock(
  state: EconomyState,
  parcours: Parcours,
  ref: BlockRef,
): UnlockVerdict {
  const record = state.blocks[ref.block.id];
  if (record?.unlocked) return { ok: false, reason: 'already' };
  if (!state.modules[ref.moduleId]?.unlocked) {
    return { ok: false, reason: 'module', detail: 'module non ouvert' };
  }
  if (!isPlayable(ref.block)) {
    return { ok: false, reason: 'quiz', detail: 'quizz indisponible pour ce bloc' };
  }

  const open = Object.entries(state.blocks)
    .filter(([id, rec]) => rec.unlocked && rec.best < ECONOMY.passScore && !progressHas(state, id))
    .length;
  if (open >= ECONOMY.maxOpenBlocks) {
    return {
      ok: false,
      reason: 'open-blocks',
      detail: `terminez d’abord ${String(ECONOMY.maxOpenBlocks)} blocs déjà ouverts`,
    };
  }

  // Le solde est vérifié avant la séquence : « il te manque 3 É » est plus
  // utile que « valide le bloc précédent » quand les deux manquent.
  if (state.balance < ECONOMY.blockCost) {
    return { ok: false, reason: 'balance', detail: `il manque ${String(ECONOMY.blockCost - state.balance)} É` };
  }

  const prereq = prerequisitesMet(state, parcours, ref);
  if (!prereq.ok) return prereq;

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

function progressHas(state: EconomyState, blockId: string): boolean {
  return (state.blocks[blockId]?.best ?? 0) >= ECONOMY.passScore;
}

export interface ApplyResult {
  state: EconomyState;
  /** Transactions de l'opération, dans l'ordre. */
  earned: Transaction[];
  /** Message utilisateur quand c'est refusé. */
  refused?: string;
}

/** Ouvre un module : paie le prix, marque comme débloqué. */
export function unlockModule(state: EconomyState, moduleId: string): ApplyResult {
  const verdict = canUnlockModule(state, moduleId);
  if (!verdict.ok) return { state, earned: [], refused: verdict.detail ?? 'impossible' };
  const tx: Transaction = { kind: 'module', amount: -ECONOMY.moduleCost, ref: moduleId, at: Date.now() };
  return {
    state: {
      ...state,
      balance: state.balance + tx.amount,
      modules: { ...state.modules, [moduleId]: { unlocked: true } },
      journal: [...state.journal, tx],
    },
    earned: [tx],
  };
}

/** Ouvre un bloc : paie, marque ouvert. Les tentatives restent gratuites. */
export function unlockBlock(
  state: EconomyState,
  parcours: Parcours,
  ref: BlockRef,
): ApplyResult {
  const verdict = canUnlockBlock(state, parcours, ref);
  if (!verdict.ok) return { state, earned: [], refused: verdict.detail ?? 'impossible' };
  const tx: Transaction = { kind: 'unlock', amount: -ECONOMY.blockCost, ref: ref.block.id, at: Date.now() };
  return {
    state: {
      ...state,
      balance: state.balance + tx.amount,
      blocks: {
        ...state.blocks,
        [ref.block.id]: { best: state.blocks[ref.block.id]?.best ?? 0, attempts: state.blocks[ref.block.id]?.attempts ?? 0, unlocked: true },
      },
      journal: [...state.journal, tx],
    },
    earned: [tx],
  };
}

/**
 * Enregistre une tentative et verse les récompenses.
 *
 * Les bonus de niveau ne sont versés qu'une fois : `claimed` les mémorise.
 * Une tentative ratée ne coûte rien et ne verse rien.
 */
export function submitAttempt(
  state: EconomyState,
  parcours: Parcours,
  ref: BlockRef,
  score: number,
): ApplyResult {
  const record = state.blocks[ref.block.id] ?? { best: 0, attempts: 0, unlocked: false };
  // Le paiement est la seule porte d'entrée : sans cette garde, atteindre
  // l'écran d'un bloc (par « Bloc suivant », par exemple) suffirait à jouer.
  if (!record.unlocked) {
    return { state, earned: [], refused: 'bloc non ouvert' };
  }
  const best = Math.max(record.best, score);
  const next: EconomyState = {
    ...state,
    blocks: {
      ...state.blocks,
      [ref.block.id]: {
        best,
        attempts: record.attempts + 1,
        unlocked: record.unlocked,
        ...(best >= blockPassScore(ref.block) ? { at: Date.now() } : {}),
      },
    },
  };

  const passed = best >= blockPassScore(ref.block);
  const wasPassed = record.best >= ECONOMY.passScore;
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

/** Solde minimal garanti après une validation : la preuve du non-blocage. */
export function worstCaseBalance(parcours: Parcours): number {
  const blocks = flattenBlocks(parcours).length;
  // Coûts : tous les modules + tous les blocs. Recettes : tous les blocs.
  const costs = parcours.modules.length * ECONOMY.moduleCost + blocks * ECONOMY.blockCost;
  const rewards = blocks * ECONOMY.blockReward;
  return ECONOMY.start - costs + rewards;
}
