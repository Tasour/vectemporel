/**
 * Dialogue d'achat et de récompense.
 *
 * Deux instants doivent être explicites : **ce qui va être débité** avant
 * l'achat, et **ce qui vient d'être gagné** après une validation. Aucun des
 * deux ne doit pouvoir passer inaperçu.
 */
import { useEffect, useRef } from 'react';
import styles from './Dialogs.module.css';
import { CoinIcon } from './icons';

interface DialogShellProps {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  labelledBy: string;
}

function DialogShell({ title, children, onClose, labelledBy }: DialogShellProps): React.ReactElement {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab') return;
      // Piège à focus : la modale doit rester une île.
      const nodes = panel.current?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea');
      if (!nodes || nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [onClose]);

  return (
    <div className={styles['backdrop']} role="presentation" onPointerDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className={styles['panel']} role="dialog" aria-modal="true" aria-labelledby={labelledBy} ref={panel}>
        <h2 className={styles['panelTitle']} id={labelledBy}>{title}</h2>
        {children}
        <button ref={closeRef} type="button" className={styles['close']} onClick={onClose} aria-label="Fermer">×</button>
      </div>
    </div>
  );
}

export interface PurchaseRequest {
  /** Seuls les objets cosmétiques s'achètent : modules et blocs sont gratuits. */
  kind: 'cosmetic' | 'module' | 'block';
  title: string;
  cost: number;
  balance: number;
  /** Détail affiché sous le titre (chapitres, blocs, durée…). */
  detail?: string;
  /** Phrase d'explication adaptée à l'objet acheté. */
  hint?: string;
}

interface PurchaseDialogProps {
  request: PurchaseRequest;
  onCancel: () => void;
  onConfirm: () => void;
}

export function PurchaseDialog({ request, onCancel, onConfirm }: PurchaseDialogProps): React.ReactElement {
  const after = request.balance - request.cost;
  const missing = after < 0 ? -after : 0;

  const cosmetic = request.kind === 'cosmetic';
  return (
    <DialogShell
      title={`${cosmetic ? 'Acheter' : 'Ouvrir'} « ${request.title} »`}
      onClose={onCancel}
      labelledBy="purchase-title"
    >
      <dl className={styles['figures']}>
        <div>
          <dt>{cosmetic ? 'Prix' : 'Coût'}</dt>
          <dd><CoinIcon /> {request.cost} É</dd>
        </div>
        <div>
          <dt>Score actuel</dt>
          <dd>{request.balance} É</dd>
        </div>
        <div>
          <dt>Après l’achat</dt>
          <dd data-testid="purchase-after">{missing > 0 ? 'insuffisant' : `${String(after)} É`}</dd>
        </div>
      </dl>

      {request.detail && <p className={styles['detail']}>{request.detail}</p>}
      <p className={styles['hint']}>
        {request.hint ?? 'Objet cosmétique : il ne débloque aucun contenu, tout le parcours reste accessible gratuitement.'}
      </p>

      <div className={styles['actions']}>
        <button type="button" className={styles['secondary']} onClick={onCancel}>Annuler</button>
        <button
          type="button"
          className={styles['primary']}
          onClick={onConfirm}
          disabled={missing > 0}
        >
          {missing > 0 ? `Il manque ${String(missing)} É` : `Acheter ${String(request.cost)} É`}
        </button>
      </div>
    </DialogShell>
  );
}

export interface RewardLine {
  label: string;
  amount: number;
}

interface RewardDialogProps {
  title: string;
  score?: number;
  lines: RewardLine[];
  balance: number;
  success: boolean;
  passScore: number;
  onClose: () => void;
  onNext?: () => void;
}

export function RewardDialog({
  title, score, lines, balance, success, passScore, onClose, onNext,
}: RewardDialogProps): React.ReactElement {
  const total = lines.reduce((sum, line) => sum + line.amount, 0);

  return (
    <DialogShell
      title={success ? 'Bloc validé' : 'Pas encore'}
      onClose={onClose}
      labelledBy="reward-title"
    >
      <p className={styles['rewardTitle']}>{title}</p>
      {score !== undefined && (
        <p className={styles['score']} data-testid="reward-score">{score} / 10</p>
      )}

      {success ? (
        <>
          {lines.length > 0 ? (
            <ul className={styles['lines']}>
              {lines.map((line) => (
                <li key={line.label}>
                  <span>{line.label}</span>
                  <span className={styles['gain']}>+{line.amount} É</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles['hint']}>Récompense déjà versée pour ce bloc.</p>
          )}
          <p className={styles['balance']}>
            Nouveau solde : <strong data-testid="reward-balance">{balance} É</strong>
            {total > 0 && <span className={styles['gain']}> (+{total} É)</span>}
          </p>
          <div className={styles['actions']}>
            <button type="button" className={styles['secondary']} onClick={onClose}>Rester ici</button>
            {onNext && <button type="button" className={styles['primary']} onClick={onNext}>Bloc suivant</button>}
          </div>
        </>
      ) : (
        <>
          <p className={styles['hint']}>
            Il faut {passScore}/10 pour valider. Aucun écu dépensé : relancez quand vous voulez.
          </p>
          <div className={styles['actions']}>
            <button type="button" className={styles['primary']} onClick={onClose}>Réessayer</button>
          </div>
        </>
      )}
    </DialogShell>
  );
}
