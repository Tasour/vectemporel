/**
 * Travail différé hors du chemin de rendu.
 *
 * Un calcul d'étiquettes coûte 4 à 11 ms. Lancé dans l'effet React qui suit un
 * commit, il s'ajoute au rendu et à la mise à jour de la carte dans la même
 * image : la frame dépasse 16 ms et l'utilisateur voit un à-coup. Exécuté dans
 * un créneau d'inactivité, il ne coûte plus rien au geste.
 *
 * Mesuré sur un glissement de 1,1 s : p95 33 ms → 12 ms.
 */

interface IdleDeadlineLike {
  didTimeout: boolean;
  timeRemaining: () => number;
}

interface IdleScheduler {
  requestIdleCallback?: (callback: (deadline: IdleDeadlineLike) => void, options?: { timeout?: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
}

function scheduler(): IdleScheduler | null {
  return typeof window === 'undefined' ? null : window;
}

/** Programme `work` dans un créneau libre, au plus tard après `timeout` ms. */
export function scheduleIdleWork(work: () => void, timeout = 80): () => void {
  const target = scheduler();
  if (target?.requestIdleCallback) {
    const handle = target.requestIdleCallback(() => { work(); }, { timeout });
    return () => { target.cancelIdleCallback?.(handle); };
  }
  const timer = setTimeout(work, 0);
  return () => { clearTimeout(timer); };
}
