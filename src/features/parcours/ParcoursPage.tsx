/**
 * Parcours : sommaire, module, bloc, quizz.
 *
 * Tout l'écran est dédié au cours (pas de carte ni de frise). Sur grand écran,
 * une colonne de progression reste visible ; sur téléphone, la même information
 * est en haut du module.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import styles from './Parcours.module.css';
import {
  BOUTIQUE,
  ECONOMY,
  canUnlockBlock,
  computeProgress,
  dueForRevision,
} from './economy';
import type { BlockRef, Parcours, ParcoursBlock, Quiz } from './types';
import { blockPassScore, flattenBlocks, isPlayable, parcoursStats } from './types';
import { ratioOf, readingRatio, saveReadingRatio } from './readingPosition';
import { ImageLightbox, type LightboxImage } from './ImageLightbox';
import { useParcoursStore } from './progressStore';
import { gradeSession, startSession, type QuizSession } from './quiz';
import { loadBlockArticle, type BlockArticle } from './blockArticle';
import { PurchaseDialog, RewardDialog, type PurchaseRequest, type RewardLine } from './Dialogs';
import { CheckIcon, CoinIcon, LockIcon, UnlockIcon } from './icons';

type View =
  | { kind: 'list' }
  | { kind: 'module'; moduleId: string }
  | { kind: 'block'; target: BlockRef };

/** Libellés du journal des transactions. */
const JOURNAL_LABELS: Record<string, string> = {
  grant: 'Dotation initiale',
  module: 'Module ouvert',
  unlock: 'Bloc ouvert',
  block: 'Bloc validé',
  axis: 'Axe terminé',
  chapter: 'Chapitre terminé',
  'module-complete': 'Module terminé',
  perfect: 'Sans-faute',
  streak: 'Série de 3 blocs',
};

function formatYear(year: number): string {
  if (year < 0) return `${String(Math.abs(year))} av. J.-C.`;
  return String(year);
}

/** URL de l'encart pour un ancrage donné (chargement initial de l'iframe). */
function mapUrl(focus: NonNullable<ParcoursBlock['focus']>): string {
  const params = new URLSearchParams();
  params.set('embed', '1');
  if (focus.year !== undefined) params.set('year', String(focus.year));
  const place = focus.place ?? [2.2, 46.6];
  params.set('pos', `${place[1].toFixed(2)},${place[0].toFixed(2)},${focus.place ? '4.5' : '4'}`);
  return new URL(`index.html?${params.toString()}`, document.baseURI).toString();
}

function formatRange(from: number, to: number): string {
  return `${formatYear(from)} – ${formatYear(to)}`;
}

export function ParcoursPage(): React.ReactElement {
  const { slug = 'france' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [parcours, setParcours] = useState<Parcours | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [notice, setNotice] = useState<string | null>(null);
  /** Achat en attente de confirmation : rien n'est débité avant le « oui ». */
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [reading, setReading] = useState(0);
  const [lightbox, setLightbox] = useState<LightboxImage | null>(null);

  const [pending, setPending] = useState<
    { kind: 'module'; moduleId: string; title: string; detail: string }
    | { kind: 'block'; target: BlockRef }
    | { kind: 'cosmetic'; id: string; title: string; cost: number; detail: string }
    | null
  >(null);
  /** Récompense à afficher après une tentative. */
  const [reward, setReward] = useState<{
    title: string; score: number; lines: RewardLine[]; success: boolean;
    passScore: number;
    next?: (() => void) | undefined;
  } | null>(null);


  const open = useParcoursStore((s) => s.open);
  const buyBlock = useParcoursStore((s) => s.buyBlock);
  const buyModule = useParcoursStore((s) => s.buyModule);
  const markOpened = useParcoursStore((s) => s.markOpened);
  const resetProgress = useParcoursStore((s) => s.reset);
  const buyCosmeticItem = useParcoursStore((s) => s.buyCosmetic);
  const state = useParcoursStore((s) => s.state);

  const revision = useMemo(
    () => (parcours ? dueForRevision(state, parcours) : []),
    [parcours, state],
  );

  const openBlockRef = (ref: BlockRef): void => { onResumeFromAside(ref); };

  const onResumeFromAside = (ref: BlockRef): void => {
    setNotice(null);
    if (state.blocks[ref.block.id]?.unlocked || !isPlayable(ref.block)) {
      setView({ kind: 'block', target: ref });
    } else {
      setPending({ kind: 'block', target: ref });
    }
  };

  useEffect(() => {
    const guard = { cancelled: false };
    void (async () => {
      try {
        // `document.baseURI` tient compte du sous-dossier de publication
        // (/vectemporel/ sur GitHub Pages) ; `BASE_URL` ne le fait pas ici.
        const response = await fetch(new URL(`parcours/${slug}/index.json`, document.baseURI).toString());
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as Parcours;
        if (guard.cancelled) return;
        setParcours(data);
        open(data);
      } catch {
        if (!guard.cancelled) setError('Ce parcours n’est pas disponible hors ligne.');
      }
    })();
    return () => { guard.cancelled = true; };
  }, [slug, open]);

  const progress = useMemo(
    () => (parcours ? computeProgress(state, parcours) : null),
    [parcours, state],
  );
  const stats = useMemo(() => (parcours ? parcoursStats(parcours) : null), [parcours]);
  const refs = useMemo(() => (parcours ? flattenBlocks(parcours) : []), [parcours]);

  /** Questions souvent ratées : un énoncé ambigu se repère ici. */
  const hardQuestions = useMemo(() => {
    const stats = state.questionStats ?? {};
    return Object.entries(stats)
      .filter(([, value]) => value.seen >= 3 && value.wrong / value.seen >= 0.5)
      .map(([key, value]) => {
        const blockRef = refs.find((r) => r.block.id === value.blockId) ?? null;
        return { key, label: key.slice(0, 70), ref: blockRef };
      })
      .filter((item): item is { key: string; label: string; ref: BlockRef } => item.ref !== null)
      .slice(0, 6);
  }, [refs, state.questionStats]);


  if (error) {
    return (
      <div className={styles['page']}>
        <header className={styles['header']}>
          <button type="button" className={styles['back']} onClick={() => { void navigate('/'); }} aria-label="Retour">‹</button>
          <h1 className={styles['title']}>Parcours</h1>
        </header>
        <div className={styles['body']}>
          <p className={styles['notice']}>{error}</p>
        </div>
      </div>
    );
  }

  if (!parcours || !progress || !stats) {
    return (
      <div className={styles['page']}>
        <header className={styles['header']}>
          <button type="button" className={styles['back']} onClick={() => { void navigate('/'); }} aria-label="Retour">‹</button>
          <h1 className={styles['title']}>Chargement…</h1>
        </header>
      </div>
    );
  }

  const purchaseRequest: PurchaseRequest | null = (() => {
    if (!pending) return null;
    if (pending.kind === 'module') {
      return {
        kind: 'module',
        title: pending.title,
        cost: ECONOMY.moduleCost,
        balance: state.balance,
        detail: pending.detail,
        hint: 'Achat définitif, conservé avec votre progression.',
      };
    }
    if (pending.kind === 'cosmetic') {
      return {
        kind: 'block',
        title: pending.title,
        cost: pending.cost,
        balance: state.balance,
        detail: pending.detail,
        hint: 'Achat définitif, conservé avec votre progression.',
      };
    }
    const block = pending.target.block;
    return {
      kind: 'block',
      title: block.title,
      cost: ECONOMY.blockCost,
      balance: state.balance,
      detail: `${String(block.minutes)} min · ${block.objective}`,
    };
  })();

  const confirmPurchase = (): void => {
    if (!pending) return;
    if (pending.kind === 'module') {
      const refused = buyModule(pending.moduleId);
      if (refused) {
        setNotice(refused);
        setPending(null);
        return;
      }
      setPending(null);
      setView({ kind: 'module', moduleId: pending.moduleId });
      return;
    }
    if (pending.kind === 'cosmetic') {
      const refused = buyCosmeticItem(pending.id);
      setPending(null);
      if (refused) setNotice(refused);
      return;
    }
    const refused = buyBlock(parcours, pending.target);
    if (refused) {
      setNotice(refused);
      setPending(null);
      return;
    }
    const target = pending.target;
    setPending(null);
    markOpened(target.block.id);
    setView({ kind: 'block', target });
  };

  const totalDone = progress.validated.size;
  const percent = stats.playable > 0 ? Math.round((totalDone / stats.playable) * 100) : 0;

  const openBlock = (ref: BlockRef): void => {
    setNotice(null);
    if (!isPlayable(ref.block)) {
      // Pas de quizz : la page reste lisible, sans achat ni progression.
      setView({ kind: 'block', target: ref });
      return;
    }
    const already = state.blocks[ref.block.id]?.unlocked;
    if (!already) {
      setPending({ kind: 'block', target: ref });
      return;
    }
    setView({ kind: 'block', target: ref });
  };

  const theme = state.purchases?.includes('theme-cuivre') ?? false;
  const sealed = state.purchases?.includes('sceau') ?? false;

  return (
    <div className={[styles['page'], theme ? styles['copper'] : ''].filter(Boolean).join(' ')}>
      <header className={styles['header']}>
        <button
          type="button"
          className={styles['back']}
          aria-label="Retour"
          onClick={() => {
            if (view.kind === 'block') setView({ kind: 'module', moduleId: view.target.moduleId });
            else if (view.kind === 'module') setView({ kind: 'list' });
            else void navigate('/');
          }}
        >
          ‹
        </button>
        <h1 className={styles['title']}>
          {view.kind === 'list' ? parcours.title : view.kind === 'module'
            ? (parcours.modules.find((m) => m.id === view.moduleId)?.title ?? parcours.title)
            : view.target.block.title}
          {sealed && <span className={styles['seal']} title="Sceau du parcours"> ✦</span>}
        </h1>
        <span className={styles['wallet']} aria-label={`Solde ${String(state.balance)} écus`}>
          {state.balance} É
        </span>
      </header>

      <div className={styles['body']} ref={bodyRef}>
        <div className={styles['main']}>
          {notice && <p className={styles['notice']} role="status">{notice}</p>}

          {view.kind === 'list' && (
            <ModuleList
              parcours={parcours}
              openModules={state.modules}
              done={totalDone}
              total={stats.playable}
              percent={percent}
              minutes={stats.minutes}
              progress={progress}
              balance={state.balance}
              last={(refs.find((r) => r.block.id === state.lastBlockId) ?? null)}
              onResume={(blockRef) => {
                setNotice(null);
                if (state.blocks[blockRef.block.id]?.unlocked || !isPlayable(blockRef.block)) {
                  setView({ kind: 'block', target: blockRef });
                } else {
                  setPending({ kind: 'block', target: blockRef });
                }
              }}
              onOpen={(moduleId) => {
                setNotice(null);
                if (state.modules[moduleId]?.unlocked) {
                  setView({ kind: 'module', moduleId });
                  return;
                }
                const module = parcours.modules.find((m) => m.id === moduleId);
                const blocks = module
                  ? flattenBlocks({ ...parcours, modules: [module] }).length
                  : 0;
                setPending({
                  kind: 'module',
                  moduleId,
                  title: module?.title ?? moduleId,
                  detail: module
                    ? `${String(module.chapters.length)} chapitres · ${String(blocks)} blocs`
                    : '',
                });
              }}
            />
          )}

          {view.kind === 'module' && (
            <ModuleView
              parcours={parcours}
              moduleId={view.moduleId}
              refs={refs}
              progress={progress}
              state={state}
              onOpenBlock={openBlock}
            />
          )}

          {view.kind === 'block' && (
            <BlockView
              key={view.target.block.id}
              parcours={parcours}
              target={view.target}
              scroller={bodyRef}
              onImage={setLightbox}
              onReading={setReading}
              onReward={setReward}
              onDone={() => {
                const siblings = refs.filter(
                  (r) => r.axisId === view.target.axisId && r.index > view.target.index,
                );
                const target = siblings[0];
                if (!target) {
                  setView({ kind: 'module', moduleId: view.target.moduleId });
                  return;
                }
                if (state.blocks[target.block.id]?.unlocked) {
                  setView({ kind: 'block', target });
                } else {
                  // Le passage au bloc suivant reste un achat : il ne doit pas
                  // exister de chemin qui ouvre un bloc sans le payer.
                  setPending({ kind: 'block', target });
                }
              }}
            />
          )}
        </div>

        {view.kind === 'list' && (
        <section className={styles['side']}>
          <p className={styles['meta']}>
            <span>{String(stats.modules)} modules</span>
            <span>{String(stats.chapters)} chapitres</span>
            <span>{String(stats.playable)} blocs</span>
            <span>{String(Math.round(stats.minutes / 60))} h</span>
          </p>
          <div className={styles['bar']} aria-hidden="true">
            <div className={styles['barFill']} style={{ width: `${String(percent)}%` }} />
          </div>
          <p className={styles['meta']}>
            <span>{totalDone} / {stats.playable} blocs validés</span>
            <span>{percent} %</span>
          </p>
          <p className={styles['notice']}>
            Chaque bloc se débloque pour {ECONOMY.blockCost} É et rapporte {ECONOMY.blockReward} É
            une fois validé à 8/10 minimum (4/5 pour un bloc court). Un échec ne coûte rien : les
            tentatives sont illimitées.
          </p>
          <section className={styles['shop']} aria-label="Boutique">
            <h2 className={styles['shopTitle']}>Boutique</h2>
            <ul className={styles['shopList']}>
              {BOUTIQUE.map((item) => {
                const owned = state.purchases?.includes(item.id) ?? false;
                return (
                  <li key={item.id}>
                    <span>
                      {item.label}
                      <small>{item.detail}</small>
                    </span>
                    {owned ? (
                      <span className={styles['owned']}>acquis</span>
                    ) : (
                      <button
                        type="button"
                        className={styles['shopBuy']}
                        onClick={() => {
                          setPending({
                            kind: 'cosmetic',
                            id: item.id,
                            title: item.label,
                            cost: item.cost,
                            detail: item.detail,
                          });
                        }}
                      >
                        {item.cost} É
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {hardQuestions.length > 0 && (
            <section className={styles['revision']} aria-label="Questions à revoir">
              <h2 className={styles['revisionTitle']}>
                Questions à revoir ({hardQuestions.length})
              </h2>
              <ul className={styles['revisionList']}>
                {hardQuestions.slice(0, 4).map((item) => (
                  <li key={item.key}>
                    <button type="button" onClick={() => { openBlockRef(item.ref); }}>
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {revision.length > 0 && (
            <section className={styles['revision']} aria-label="À réviser">
              <h2 className={styles['revisionTitle']}>À réviser ({revision.length})</h2>
              <ul className={styles['revisionList']}>
                {revision.slice(0, 5).map((ref) => (
                  <li key={ref.block.id}>
                    <button type="button" onClick={() => { onResumeFromAside(ref); }}>
                      {ref.block.title}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <details className={styles['journal']}>
            <summary className={styles['journalTitle']}>
              Journal des écus ({state.journal.length})
            </summary>
            <ul className={styles['journalList']}>
              {[...state.journal].slice(-14).reverse().map((tx, index) => (
                <li key={`${String(tx.at)}-${String(index)}`}>
                  <span>{JOURNAL_LABELS[tx.kind] ?? tx.kind}</span>
                  <span className={tx.amount < 0 ? styles['spend'] : styles['gain']}>
                    {tx.amount > 0 ? '+' : ''}{String(tx.amount)} É
                  </span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className={styles['secondary']}
              onClick={() => {
                if (window.confirm('Réinitialiser la progression et le solde de ce parcours ?')) {
                  resetProgress();
                  setReward(null);
                  setPending(null);
                  setView({ kind: 'list' });
                }
              }}
            >
              Réinitialiser la progression
            </button>
          </details>

          {stats.withoutQuiz.length > 0 && (
            <p className={styles['notice']}>
              {stats.withoutQuiz.length} bloc(s) sans quizz : ils ne sont pas jouables et ne
              comptent pas dans la progression.
            </p>
          )}
        </section>
        )}
      </div>

      <ImageLightbox image={lightbox} onClose={() => { setLightbox(null); }} />

      {view.kind === 'block' && (
        <div className={styles['readingBar']} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(reading * 100)} aria-label="Avancée de lecture">
          <div className={styles['readingFill']} style={{ width: `${String(Math.round(reading * 100))}%` }} />
          <span className={styles['readingPct']}>{Math.round(reading * 100)} %</span>
        </div>
      )}

      {purchaseRequest && (
        <PurchaseDialog
          request={purchaseRequest}
          onCancel={() => { setPending(null); }}
          onConfirm={confirmPurchase}
        />
      )}

      {reward && (
        <RewardDialog
          title={reward.title}
          score={reward.score}
          lines={reward.lines}
          balance={state.balance}
          success={reward.success}
          passScore={reward.passScore}
          onClose={() => { setReward(null); }}
          {...(reward.next ? { onNext: reward.next } : {})}
        />
      )}
    </div>
  );
}

interface ModuleListProps {
  parcours: Parcours;
  openModules: Record<string, { unlocked: boolean }>;
  last: BlockRef | null;
  onResume: (ref: BlockRef) => void;
  done: number;
  total: number;
  percent: number;
  minutes: number;
  progress: ReturnType<typeof computeProgress>;
  balance: number;
  onOpen: (moduleId: string) => void;
}

function ModuleList({ parcours, openModules, last, onResume, done, total, percent, minutes, progress, balance, onOpen }: ModuleListProps): React.ReactElement {
  return (
    <>
      <p className={styles['subtitle']}>{parcours.subtitle}</p>
      <div className={styles['bar']} aria-hidden="true">
        <div className={styles['barFill']} style={{ width: `${String(percent)}%` }} />
      </div>
      <p className={styles['meta']}>
        <span>{done} / {total} blocs</span>
        <span>{String(Math.round(minutes / 60))} h de lecture</span>
        <span>solde {balance} É</span>
      </p>
      {last && (
        <button
          type="button"
          className={styles['resume']}
          onClick={() => { onResume(last); }}
        >
          <span className={styles['resumeLabel']}>Reprendre la lecture</span>
          <span className={styles['resumeTitle']}>{last.block.title}</span>
        </button>
      )}
      <div style={{ marginTop: 16 }}>
        {parcours.modules.map((module) => {
          const counter = progress.perModule.get(module.id) ?? { done: 0, total: 0 };
          const modulePercent = counter.total > 0 ? Math.round((counter.done / counter.total) * 100) : 0;
          const progressModuleUnlocked = openModules[module.id]?.unlocked ?? false;
          return (
            <button
              key={module.id}
              type="button"
              className={styles['moduleCard']}
              onClick={() => { onOpen(module.id); }}
            >
              <span className={styles['moduleHead']}>
                <span className={styles['moduleName']}>{module.title}</span>
                <span className={styles['moduleDates']}>{formatRange(module.from, module.to)}</span>
              </span>
              <div className={styles['bar']} aria-hidden="true">
                <div className={styles['barFill']} style={{ width: `${String(modulePercent)}%` }} />
              </div>
              <span className={styles['meta']}>
                <span className={styles['moduleState']}>
                  {progressModuleUnlocked
                    ? <UnlockIcon size={13} className={styles['iconBuy']} />
                    : <LockIcon size={13} className={styles['iconLock']} />}
                  {progressModuleUnlocked ? 'ouvert' : `${String(ECONOMY.moduleCost)} É`}
                </span>
                <span>{module.chapters.length} chapitres</span>
                <span>{counter.done} / {counter.total} blocs</span>
                <span>{modulePercent} %</span>
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

interface ModuleViewProps {
  parcours: Parcours;
  moduleId: string;
  refs: BlockRef[];
  progress: ReturnType<typeof computeProgress>;
  state: ReturnType<typeof useParcoursStore.getState>['state'];
  onOpenBlock: (ref: BlockRef) => void;
}

function ModuleView({ parcours, moduleId, refs, progress, state, onOpenBlock }: ModuleViewProps): React.ReactElement {
  const module = parcours.modules.find((m) => m.id === moduleId);
  if (!module) return <p className={styles['notice']}>Module introuvable.</p>;

  return (
    <>
      {module.chapters.map((chapter) => (
        <section key={chapter.id} className={styles['chapter']}>
          <h2 className={styles['chapterTitle']}>{chapter.title}</h2>
          {chapter.axes.map((axis) => (
            <div key={axis.id}>
              <h3 className={styles['axisTitle']}>{axis.title}</h3>
              {axis.blocks.map((block) => {
                const ref = refs.find((r) => r.block.id === block.id);
                if (!ref) return null;
                const record = state.blocks[block.id];
                const best = record?.best ?? 0;
                const validated = best >= blockPassScore(block);
                const unlocked = record?.unlocked ?? false;
                const verdict = canUnlockBlock(state, parcours, ref);
                const playable = isPlayable(block);
                const lockedBySequence = !unlocked && verdict.reason === 'prerequisite';
                return (
                  <button
                    key={block.id}
                    type="button"
                    className={styles['blockRow']}
                    disabled={playable && !unlocked && verdict.reason === 'prerequisite'}
                    onClick={() => { onOpenBlock(ref); }}
                    title={playable ? block.objective : 'Aucun quizz validé pour ce bloc'}
                  >
                    <span className={styles['status']} aria-hidden="true">
                      {validated
                        ? <CheckIcon size={15} className={styles['iconOk']} />
                        : unlocked
                          ? <span className={styles['dotOpen']} />
                          : lockedBySequence
                            ? <LockIcon size={15} className={styles['iconLock']} />
                            : playable
                              ? <UnlockIcon size={15} className={styles['iconBuy']} />
                              : <span className={styles['dotOff']} />}
                    </span>
                    <span>{block.title}</span>
                    {validated && <span className={styles['blockTime']}>{best}/10</span>}
                    {!validated && unlocked && <span className={styles['blockTime']}>à valider</span>}
                    {!validated && !unlocked && (
                      <span className={styles['blockTime']}>
                        {lockedBySequence
                          ? 'verrouillé'
                          : playable
                            ? (
                              <span className={styles['priceTag']}>
                                {ECONOMY.blockCost}<CoinIcon size={12} />
                              </span>
                            )
                            : 'indisponible'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </section>
      ))}
      <p className={styles['notice']}>
        Progression interne : chaque bloc d’un axe attend le précédent, et un axe attend que le
        précédent atteigne {String(Math.round(ECONOMY.axisGate * 100))} %.
      </p>
      <p className={styles['notice']}>
        {progress.perModule.get(module.id)?.done ?? 0} / {progress.perModule.get(module.id)?.total ?? 0} blocs validés.
      </p>
    </>
  );
}

interface BlockViewProps {
  parcours: Parcours;
  target: BlockRef;
  /** Conteneur défilant de la page, où vit la position de lecture. */
  scroller: React.RefObject<HTMLDivElement | null>;
  /** Ratio de lecture courant, pour la barre du bas. */
  onReading: (ratio: number) => void;
  /** Ouvre une image de l'article dans la visionneuse. */
  onImage: (image: LightboxImage) => void;
  onDone: (next: boolean) => void;
  onReward: (reward: {
    title: string; score: number; lines: RewardLine[]; success: boolean;
    passScore: number;
    next?: (() => void) | undefined;
  }) => void;
}

function BlockView({ parcours, target, scroller, onReading, onImage, onDone, onReward }: BlockViewProps): React.ReactElement {
  const block: ParcoursBlock = target.block;
  const [article, setArticle] = useState<BlockArticle | null>(null);
  const [quiz, setQuiz] = useState<Quiz | null>(block.quiz ?? null);
  const [session, setSession] = useState<QuizSession | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [result, setResult] = useState<{ score: number; earned: number } | null>(null);
  /** Erreurs de la dernière tentative, avec la phrase qui prouve la réponse. */
  const [corrections, setCorrections] = useState<
    { question: string; answer: string; evidence: string }[]
  >([]);
  const [attempt, setAttempt] = useState(0);

  const submit = useParcoursStore((s) => s.attempt);
  const recordAnswers = useParcoursStore((s) => s.recordAnswers);

  useEffect(() => {
    const guard = { cancelled: false };
    void (async () => {
      const loaded = await loadBlockArticle(block.lang, block.title);
      if (!guard.cancelled) setArticle(loaded);
    })();
    return () => { guard.cancelled = true; };
  }, [block.lang, block.title]);

  // Le quizz est servi à part : on ne le télécharge qu'à l'ouverture du bloc.
  useEffect(() => {
    if (block.quiz || !block.quizFile) return;
    const quizFile = block.quizFile;
    const guard = { cancelled: false };
    void (async () => {
      try {
        const url = new URL(`parcours/${parcours.slug}/quiz/${quizFile}`, document.baseURI);
        const response = await fetch(url);
        if (!response.ok) return;
        const data = (await response.json()) as Quiz;
        if (!guard.cancelled) setQuiz(data);
      } catch {
        // Pas de quizz : l'écran proposera seulement la lecture.
      }
    })();
    return () => { guard.cancelled = true; };
  }, [block.quiz, block.quizFile, parcours.slug]);

  const begin = useCallback((): void => {
    if (!quiz) return;
    setSession(startSession(quiz, block.id, attempt));
    setAnswers(Array.from({ length: 10 }, () => null));
    setResult(null);
    setCorrections([]);
  }, [block.id, quiz, attempt]);

  const validate = (): void => {
    if (!session) return;
    const { score, wrong } = gradeSession(session, answers);
    recordAnswers(block.id, session.questions.map((question, index) => ({
      key: question.question,
      correct: answers[index] === question.correct,
    })));

    setCorrections(wrong.map((index) => {
      const question = session.questions[index];
      const source = quiz?.questions.find((q) => q.question === question?.question);
      return {
        question: question?.question ?? '',
        answer: source ? source.options[source.answer] : '',
        evidence: source?.evidence ?? '',
      };
    }));
    const earned = submit(parcours, target, score);
    const amount = earned.reduce((sum, t) => sum + t.amount, 0);
    setResult({ score, earned: amount });
    setAttempt(attempt + 1);

    // La récompense s'annonce dans une fenêtre : ce qui est gagné doit se voir.
    const labels: Record<string, string> = {
      block: 'Bloc validé',
      axis: 'Axe terminé',
      chapter: 'Chapitre terminé',
      'module-complete': 'Module terminé',
      perfect: 'Sans-faute',
      streak: 'Série de 3 blocs',
    };
    onReward({
      title: block.title,
      score,
      lines: earned.map((tx) => ({
        label: labels[tx.kind] ?? tx.kind,
        amount: tx.amount,
      })),
      success: score >= blockPassScore(block),
      passScore: blockPassScore(block),
      next: score >= blockPassScore(block) ? () => { onDone(true); } : undefined,
    });
  };

  // Position de lecture : on reprend là où on s'était arrêté, et on enregistre
  // en défilant. Le ratio survit à un changement de police ou de largeur.
  useEffect(() => {
    const node = scroller.current;
    if (!node) return undefined;
    let frame = 0;
    let lastSaved = 0;
    // Le conteneur est réutilisé par les autres vues (sommaire, module) : au
    // démontage, sa hauteur ne décrit plus l'article, donc on enregistre la
    // dernière position observée dans le bloc, pas un ratio recalculé.
    let lastRatio = readingRatio(parcours.slug, block.id);

    const apply = (): void => {
      const ratio = ratioOf(node);
      lastRatio = ratio;
      onReading(ratio);
    };

    const saved = readingRatio(parcours.slug, block.id);
    let userMoved = false;
    const markUser = (): void => { userMoved = true; };

    // Les images de Wikipédia arrivent après le texte : la hauteur du bloc
    // grandit pendant plusieurs secondes. On replace donc le curseur tant que
    // la hauteur change, et on s'arrête dès que l'utilisateur touche au scroll
    // ou que la page s'est stabilisée.
    const restore = (): void => {
      let attempts = 0;
      const tick = (): void => {
        if (userMoved) return;
        const span = node.scrollHeight - node.clientHeight;
        node.scrollTop = saved * Math.max(0, span);
        apply();
        attempts += 1;
        // L'article arrive par requête : sa hauteur grandit pendant plusieurs
        // secondes. On replace jusqu'à ce que la page soit stable ET que le
        // texte soit là, avec une borne de sécurité.
        const ready = node.querySelector('.prose') !== null;
        const stable = span === node.scrollHeight - node.clientHeight && span > 0;
        if (attempts > 25) return;
        setTimeout(tick, ready && stable && attempts > 3 ? 800 : 300);
      };
      tick();
    };

    const onScroll = (): void => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const ratio = ratioOf(node);
        lastRatio = ratio;
        onReading(ratio);
        const now = Date.now();
        if (now - lastSaved > 400) {
          lastSaved = now;
          saveReadingRatio(parcours.slug, block.id, ratio);
        }
      });
    };

    node.addEventListener('scroll', onScroll, { passive: true });
    node.addEventListener('wheel', markUser, { passive: true });
    node.addEventListener('touchstart', markUser, { passive: true });
    node.addEventListener('keydown', markUser);
    // Le contenu arrive après l'article : on replace une fois la mise en page
    // stabilisée, sinon la hauteur n'est pas encore connue.
    const timers = [requestAnimationFrame(restore)];

    return () => {
      node.removeEventListener('scroll', onScroll);
      node.removeEventListener('wheel', markUser);
      node.removeEventListener('touchstart', markUser);
      node.removeEventListener('keydown', markUser);
      for (const handle of timers) if (typeof handle === 'number') { clearTimeout(handle); cancelAnimationFrame(handle); }
      saveReadingRatio(parcours.slug, block.id, lastRatio);
    };
  }, [block.id, onReading, parcours.slug, scroller]);

  const focus = block.focus;
  const mapHref = focus ? mapUrl(focus) : null;

  return (
    <>
      <p className={styles['meta']}>
        <span>{block.minutes} min</span>
        <span>{block.objective}</span>
      </p>
      {focus && (
        <p className={styles['meta']}>
          <span>
            {focus.year !== undefined ? `Année ${formatYear(focus.year)}` : ''}
            {focus.place ? ` · ${focus.place[1].toFixed(2)}, ${focus.place[0].toFixed(2)}` : ''}
          </span>
          {mapHref && (
            <a href={mapHref} target="_blank" rel="noopener noreferrer">Voir sur la carte ↗</a>
          )}
        </p>
      )}

      {article ? (
        <div
          className={[styles['article'], 'prose'].filter(Boolean).join(' ')}
          lang={article.lang}
          onClick={(event) => {
            const target2 = event.target as HTMLElement;
            if (target2.tagName !== 'IMG') return;
            const img = target2 as HTMLImageElement;
            event.preventDefault();
            const figure = img.closest('figure, .thumb');
            const caption = figure
              ? (figure.querySelector('figcaption, .thumbcaption')?.textContent ?? '').trim()
              : '';
            onImage({
              src: img.currentSrc || img.src,
              alt: img.alt,
              ...(caption ? { caption } : {}),
            });
          }}
          dangerouslySetInnerHTML={{ __html: article.html }}
        />
      ) : (
        <p className={styles['notice']}>Chargement de l’article…</p>
      )}

      <section className={styles['quiz']} aria-label="Quizz du bloc">
        {!session && !result && (
          <>
            <p className={styles['question']}>
              {quiz
                ? `Quizz : ${String(quiz.questions.length)} questions sur ce bloc`
                : 'Chargement du quizz…'}
            </p>
            <p className={styles['notice']}>
              {blockPassScore(block)}/{String(block.quizLength ?? 10)} minimum pour valider.
              Une seconde tentative est gratuite et
              redistribue les questions et les réponses.
            </p>
            <div className={styles['actions']}>
              <button type="button" className={styles['primary']} onClick={begin} disabled={!quiz}>
                {quiz ? 'Commencer le quizz' : 'Préparation…'}
              </button>
            </div>
          </>
        )}

        {session && !result && (
          <QuizRunner
            session={session}
            answers={answers}
            onAnswer={(index, option) => {
              setAnswers((previous) => {
                const next = [...previous];
                next[index] = option;
                return next;
              });
            }}
            onValidate={validate}
          />
        )}

        {result && (
          <>
            {/* Le détail des gains est dans la fenêtre de récompense : ici on
                ne garde qu'un rappel compact et le rejeu. */}
            <p className={styles['score']}>
              {result.score} / {String(block.quizLength ?? 10)}
              {result.score >= blockPassScore(block) && (
                <span className={styles['gain']}>
                  {' '}· validé{result.earned > 0 ? ` (+${String(result.earned)} É)` : ''}
                </span>
              )}
            </p>
            {result.score < blockPassScore(block) && (
              <p className={styles['notice']}>
                Il faut {blockPassScore(block)}/{String(block.quizLength ?? 10)}. Aucun écu
                dépensé : relancez quand vous voulez.
              </p>
            )}
            <div className={styles['actions']}>
              <button type="button" className={styles['secondary']} onClick={begin}>
                Rejouer
              </button>
            </div>
          </>
        )}

        {result && corrections.length > 0 && (
          <section className={styles['corrections']} aria-label="Correction">
            <h3 className={styles['correctionsTitle']}>Ce qu’il faut retenir</h3>
            <ol>
              {corrections.map((item) => (
                <li key={item.question}>
                  <p className={styles['correctionQuestion']}>{item.question}</p>
                  <p className={styles['correctionAnswer']}>Réponse : {item.answer}</p>
                  <blockquote className={styles['correctionEvidence']}>{item.evidence}</blockquote>
                </li>
              ))}
            </ol>
          </section>
        )}
      </section>

      {article && (
        <p className={styles['notice']}>
          Contenu : <a href={article.url} target="_blank" rel="noopener noreferrer">{article.title}</a>
          {' '}— Wikipédia, CC BY-SA 4.0.
        </p>
      )}
    </>
  );
}

interface QuizRunnerProps {
  session: QuizSession;
  answers: (number | null)[];
  onAnswer: (index: number, option: number) => void;
  onValidate: () => void;
}

function QuizRunner({ session, answers, onAnswer, onValidate }: QuizRunnerProps): React.ReactElement {
  const [current, setCurrent] = useState(0);

  // Clavier : 1–4 choisit une réponse, Entrée avance ou valide.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const index = Number.parseInt(event.key, 10);
      if (index >= 1 && index <= 4) {
        onAnswer(current, index - 1);
        return;
      }
      if (event.key !== 'Enter') return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      if (current < session.questions.length - 1) setCurrent(current + 1);
      else if (answers.every((a) => a !== null)) onValidate();
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [answers, current, onAnswer, onValidate, session.questions.length]);
  const question = session.questions[current];
  const answered = answers.filter((a) => a !== null).length;

  if (!question) return <p className={styles['notice']}>Quizz indisponible.</p>;

  const last = current === session.questions.length - 1;

  return (
    <>
      <p className={styles['meta']}>
        <span>Question {current + 1} / {session.questions.length}</span>
        <span>{answered} répondue(s)</span>
      </p>
      <p className={styles['question']}>{question.question}</p>
      {question.options.map((option, index) => (
        <button
          key={option}
          type="button"
          className={styles['option']}
          aria-pressed={answers[current] === index}
          onClick={() => { onAnswer(current, index); }}
        >
          <span className={styles['optionKey']}>{String.fromCharCode(65 + index)}</span>
          <span>{option}</span>
        </button>
      ))}
      <div className={styles['actions']}>
        <button
          type="button"
          className={styles['secondary']}
          onClick={() => { setCurrent((value) => Math.max(0, value - 1)); }}
          disabled={current === 0}
        >
          Précédent
        </button>
        {last ? (
          <button
            type="button"
            className={styles['primary']}
            onClick={onValidate}
            disabled={answered < session.questions.length}
          >
            Valider
          </button>
        ) : (
          <button
            type="button"
            className={styles['primary']}
            onClick={() => { setCurrent((value) => Math.min(session.questions.length - 1, value + 1)); }}
          >
            Suivant
          </button>
        )}
      </div>
    </>
  );
}
