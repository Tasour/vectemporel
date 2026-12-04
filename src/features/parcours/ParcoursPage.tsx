/**
 * Parcours : sommaire, module, bloc, quizz.
 *
 * Tout l'écran est dédié au cours (pas de carte ni de frise). Sur grand écran,
 * une colonne de progression reste visible ; sur téléphone, la même information
 * est en haut du module.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import styles from './Parcours.module.css';
import {
  ECONOMY,
  canUnlockBlock,
  computeProgress,
} from './economy';
import type { BlockRef, Parcours, ParcoursBlock } from './types';
import { flattenBlocks, parcoursStats } from './types';
import { useParcoursStore } from './progressStore';
import { gradeSession, startSession, type QuizSession } from './quiz';
import { loadBlockArticle, type BlockArticle } from './blockArticle';

type View =
  | { kind: 'list' }
  | { kind: 'module'; moduleId: string }
  | { kind: 'block'; target: BlockRef };

function formatYear(year: number): string {
  if (year < 0) return `${String(Math.abs(year))} av. J.-C.`;
  return String(year);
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

  const open = useParcoursStore((s) => s.open);
  const buyBlock = useParcoursStore((s) => s.buyBlock);
  const buyModule = useParcoursStore((s) => s.buyModule);
  const state = useParcoursStore((s) => s.state);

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

  const totalDone = progress.validated.size;
  const percent = stats.playable > 0 ? Math.round((totalDone / stats.playable) * 100) : 0;

  const openBlock = (ref: BlockRef): void => {
    setNotice(null);
    if (!ref.block.quiz) {
      setNotice(`« ${ref.block.title} » n’a pas de quizz validé : il n’est pas jouable.`);
      return;
    }
    const already = state.blocks[ref.block.id]?.unlocked;
    if (!already) {
      const refused = buyBlock(parcours, ref);
      if (refused) {
        setNotice(refused);
        return;
      }
    }
    setView({ kind: 'block', target: ref });
  };

  return (
    <div className={styles['page']}>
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
        </h1>
        <span className={styles['wallet']} aria-label={`Solde ${String(state.balance)} écus`}>
          {state.balance} É
        </span>
      </header>

      <div className={styles['body']}>
        <div className={styles['main']}>
          {notice && <p className={styles['notice']} role="status">{notice}</p>}

          {view.kind === 'list' && (
            <ModuleList
              parcours={parcours}
              done={totalDone}
              total={stats.playable}
              percent={percent}
              minutes={stats.minutes}
              progress={progress}
              balance={state.balance}
              onOpen={(moduleId) => {
                setNotice(null);
                if (!state.modules[moduleId]?.unlocked) {
                  const refused = buyModule(moduleId);
                  if (refused) {
                    setNotice(refused);
                    return;
                  }
                }
                setView({ kind: 'module', moduleId });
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
              onDone={() => {
                const siblings = refs.filter(
                  (r) => r.axisId === view.target.axisId && r.index > view.target.index,
                );
                const target = siblings[0];
                if (target) setView({ kind: 'block', target });
                else setView({ kind: 'module', moduleId: view.target.moduleId });
              }}
            />
          )}
        </div>

        <aside className={styles['side']}>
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
            une fois validé à {ECONOMY.passScore}/10 minimum. Un échec ne coûte rien : les
            tentatives sont illimitées.
          </p>
          {stats.withoutQuiz.length > 0 && (
            <p className={styles['notice']}>
              {stats.withoutQuiz.length} bloc(s) sans quizz : ils ne sont pas jouables et ne
              comptent pas dans la progression.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

interface ModuleListProps {
  parcours: Parcours;
  done: number;
  total: number;
  percent: number;
  minutes: number;
  progress: ReturnType<typeof computeProgress>;
  balance: number;
  onOpen: (moduleId: string) => void;
}

function ModuleList({ parcours, done, total, percent, minutes, progress, balance, onOpen }: ModuleListProps): React.ReactElement {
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
      <div style={{ marginTop: 16 }}>
        {parcours.modules.map((module) => {
          const counter = progress.perModule.get(module.id) ?? { done: 0, total: 0 };
          const modulePercent = counter.total > 0 ? Math.round((counter.done / counter.total) * 100) : 0;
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
                const validated = best >= ECONOMY.passScore;
                const unlocked = record?.unlocked ?? false;
                const verdict = canUnlockBlock(state, parcours, ref);
                const playable = Boolean(block.quiz);
                const status = validated ? '✓' : unlocked ? '●' : playable ? '◌' : '—';
                return (
                  <button
                    key={block.id}
                    type="button"
                    className={styles['blockRow']}
                    disabled={!playable || (!unlocked && verdict.reason === 'prerequisite')}
                    onClick={() => { onOpenBlock(ref); }}
                    title={playable ? block.objective : 'Aucun quizz validé pour ce bloc'}
                  >
                    <span className={styles['status']} aria-hidden="true">{status}</span>
                    <span>{block.title}</span>
                    {validated && <span className={styles['blockTime']}>{best}/10</span>}
                    {!validated && unlocked && <span className={styles['blockTime']}>à valider</span>}
                    {!validated && !unlocked && (
                      <span className={styles['blockTime']}>
                        {playable ? `${String(ECONOMY.blockCost)} É` : '—'}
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
  onDone: (next: boolean) => void;
}

function BlockView({ parcours, target, onDone }: BlockViewProps): React.ReactElement {
  const [article, setArticle] = useState<BlockArticle | null>(null);
  const [session, setSession] = useState<QuizSession | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [result, setResult] = useState<{ score: number; earned: number } | null>(null);
  const [attempt, setAttempt] = useState(0);

  const submit = useParcoursStore((s) => s.attempt);
  const block: ParcoursBlock = target.block;

  useEffect(() => {
    const guard = { cancelled: false };
    void (async () => {
      const loaded = await loadBlockArticle(block.lang, block.title);
      if (!guard.cancelled) setArticle(loaded);
    })();
    return () => { guard.cancelled = true; };
  }, [block.lang, block.title]);

  const begin = useCallback((): void => {
    if (!block.quiz) return;
    setSession(startSession(block.quiz, block.id, attempt));
    setAnswers(Array.from({ length: 10 }, () => null));
    setResult(null);
  }, [block.id, block.quiz, attempt]);

  const validate = (): void => {
    if (!session) return;
    const { score } = gradeSession(session, answers);
    const earned = submit(parcours, target, score);
    const amount = earned.reduce((sum, t) => sum + t.amount, 0);
    setResult({ score, earned: amount });
    setAttempt(attempt + 1);
  };

  const focus = block.focus;
  // L'encart suit le bloc : année, lieu et zoom, dans un iframe de la carte
  // en mode « embed » (sans frise ni barre d'outils).
  const mapSrc = focus
    ? (() => {
      const params = new URLSearchParams();
      params.set('embed', '1');
      if (focus.year !== undefined) params.set('year', String(focus.year));
      // Sans point précis (une période, un concept), on cadre la France : le
      // cours est français, et une carte vide n'apprend rien.
      const place = focus.place ?? [2.2, 46.6];
      params.set('pos', `${place[1].toFixed(2)},${place[0].toFixed(2)},${focus.place ? '4.5' : '4'}`);
      return new URL(`index.html?${params.toString()}`, document.baseURI).toString();
    })()
    : null;
  const mapHref = mapSrc;

  return (
    <>
      <p className={styles['meta']}>
        <span>{block.minutes} min</span>
        <span>{block.objective}</span>
      </p>
      {mapSrc && (
        <div className={styles['mapPanel']}>
          <iframe src={mapSrc} title={`Carte — ${block.title}`} loading="lazy" />
        </div>
      )}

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
        <div className={styles['article']} dangerouslySetInnerHTML={{ __html: article.html }} />
      ) : (
        <p className={styles['notice']}>Chargement de l’article…</p>
      )}

      <section className={styles['quiz']} aria-label="Quizz du bloc">
        {!session && !result && (
          <>
            <p className={styles['question']}>Quizz : 10 questions sur ce bloc</p>
            <p className={styles['notice']}>
              {ECONOMY.passScore}/10 minimum pour valider. Une seconde tentative est gratuite et
              redistribue les questions et les réponses.
            </p>
            <div className={styles['actions']}>
              <button type="button" className={styles['primary']} onClick={begin}>
                Commencer le quizz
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
            <p className={styles['score']}>{result.score} / 10</p>
            {result.score >= ECONOMY.passScore ? (
              <p className={styles['gain']}>
                Bloc validé. {result.earned > 0 ? `+${String(result.earned)} É` : 'Récompense déjà versée.'}
              </p>
            ) : (
              <p className={styles['notice']}>
                Il faut {ECONOMY.passScore}/10. Aucun écu dépensé : relancez quand vous voulez.
              </p>
            )}
            <div className={styles['actions']}>
              <button type="button" className={styles['secondary']} onClick={begin}>
                Rejouer
              </button>
              {result.score >= ECONOMY.passScore && (
                <button type="button" className={styles['primary']} onClick={() => { onDone(true); }}>
                  Bloc suivant
                </button>
              )}
            </div>
          </>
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
