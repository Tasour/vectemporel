/**
 * Parcours : sommaire, module, bloc, quizz.
 *
 * Tout l'écran est dédié au cours (pas de carte ni de frise). Sur grand écran,
 * une colonne de progression reste visible ; sur téléphone, la même information
 * est en haut du module.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useNavigate, useParams } from 'react-router';
import styles from './Parcours.module.css';
import {
  BOUTIQUE,
  ECONOMY,
  computeProgress,
  dueForRevision,
} from './economy';
import type { BlockRef, FurtherModule, FurtherWork, Parcours, ParcoursBlock, ParcoursFigure, Quiz } from './types';
import { blockPassScore, flattenBlocks, isPlayable, parcoursStats } from './types';
import { ratioOf, readingRatio, saveReadingRatio } from './readingPosition';
import { ImageLightbox, type LightboxImage } from './ImageLightbox';
import { useParcoursStore } from './progressStore';
import { gradeSession, startSession, type QuizSession } from './quiz';
import { loadPackArticle, type PackArticle } from './packArticle';
import { loadBlockArticle, type BlockArticle } from './blockArticle';
import { PurchaseDialog, RewardDialog, type PurchaseRequest, type RewardLine } from './Dialogs';
import { CheckIcon, UnlockIcon } from './icons';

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
  const { slug = 'france', moduleId, blockId } = useParams<{
    slug: string;
    moduleId?: string;
    blockId?: string;
  }>();
  const navigate = useNavigate();
  const [parcours, setParcours] = useState<Parcours | null>(null);
  /** Figures emblématiques du parcours, servies à part du manifeste. */
  const [figures, setFigures] = useState<ParcoursFigure[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Rien n'est stocké : la vue se déduit de l'URL à chaque rendu. */
  const [notice, setNotice] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [reading, setReading] = useState(0);
  const [lightbox, setLightbox] = useState<LightboxImage | null>(null);
  /** Sommaire latéral : ouvert par défaut sur PC, mémorisé d'une visite à l'autre. */
  const [navOpen, setNavOpen] = useState<boolean>(() => {
    try { return localStorage.getItem('vectemporel:sommaire') !== 'closed'; } catch { return true; }
  });

  /** Achat cosmétique en attente : rien n'est débité avant le « oui ». */
  const [pending, setPending] = useState<
    { kind: 'cosmetic'; id: string; title: string; cost: number; detail: string }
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

  useEffect(() => {
    const guard = { cancelled: false };
    void (async () => {
      try {
        const response = await fetch(new URL(`parcours/${slug}/figures.json`, document.baseURI).toString());
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as { figures: ParcoursFigure[] };
        if (!guard.cancelled) setFigures(data.figures);
      } catch {
        // Pas de figures : la page reste utilisable.
      }
    })();
    return () => { guard.cancelled = true; };
  }, [slug]);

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

  /**
   * La vue se déduit de l'URL : les liens profonds, le bouton retour du
   * navigateur et le rechargement retrouvent exactement le même écran.
   */
  const view = useMemo<View>(() => {
    if (!parcours) return { kind: 'list' };
    if (moduleId && blockId) {
      // Adresse courte (`edit-de-nantes`) ou identifiant complet : les deux
      // fonctionnent, l'URL lisible reste celle qu'on partage.
      const scoped = refs.filter((item) => item.moduleId === moduleId);
      const target = scoped.find((item) => item.block.id === blockId)
        ?? scoped.find((item) => item.block.id.endsWith(`--${blockId}`))
        ?? refs.find((item) => item.block.id.endsWith(`--${blockId}`));
      if (target) {
        // Une adresse peut nommer le mauvais module : on la corrige en place.
        if (target.moduleId !== moduleId) {
          void navigate(`/parcours/${slug}/${target.moduleId}/${blockId}`, { replace: true });
        }
        return { kind: 'block', target };
      }
    }
    if (moduleId && parcours.modules.some((module) => module.id === moduleId)) {
      return { kind: 'module', moduleId };
    }
    return { kind: 'list' };
  }, [parcours, moduleId, blockId, refs, navigate, slug]);

  /**
   * Un lien profond peut viser un module ou un bloc jamais ouverts : on les
   * ouvre (gratuitement) et on note la visite. Aucun état n'est posé ici.
   */
  useEffect(() => {
    if (!parcours || view.kind === 'list') return;
    const targetModule = view.kind === 'module' ? view.moduleId : view.target.moduleId;
    if (!state.modules[targetModule]?.unlocked) buyModule(targetModule);
    if (view.kind === 'block') {
      const target = view.target;
      if (isPlayable(target.block) && !state.blocks[target.block.id]?.unlocked) buyBlock(parcours, target);
      markOpened(target.block.id);
    }
  }, [parcours, view, state.modules, state.blocks, buyModule, buyBlock, markOpened]);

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


  // Tant que le manifeste n'est pas là (ou en cas d'erreur), rien ne se déduit.
  if (!parcours || error || !progress || !stats) {
    return (
      <div className={styles['page']}>
        <header className={styles['header']}>
          <button type="button" className={styles['back']} onClick={() => { void navigate('/'); }} aria-label="Retour">‹</button>
          <h1 className={styles['title']}>{error ?? 'Chargement…'}</h1>
        </header>
      </div>
    );
  }

  const purchaseRequest: PurchaseRequest | null = pending
    ? {
      kind: 'cosmetic',
      title: pending.title,
      cost: pending.cost,
      balance: state.balance,
      detail: pending.detail,
      hint: 'Objet cosmétique : il ne débloque aucun contenu, tout le parcours reste accessible gratuitement.',
    }
    : null;

  const confirmPurchase = (): void => {
    if (!pending) return;
    const refused = buyCosmeticItem(pending.id);
    setPending(null);
    if (refused) setNotice(refused);
  };

  const totalDone = progress.validated.size;
  const percent = stats.playable > 0 ? Math.round((totalDone / stats.playable) * 100) : 0;

  const openModule = (moduleId: string): void => {
    setNotice(null);
    if (!state.modules[moduleId]?.unlocked) {
      const refused = buyModule(moduleId);
      if (refused) { setNotice(refused); return; }
    }
    void navigate(`/parcours/${slug}/${moduleId}`);
  };

  /** Ouvre un bloc gratuitement : le module d'abord s'il ne l'est pas encore. */
  const openBlock = (ref: BlockRef): void => {
    setNotice(null);
    if (!state.modules[ref.moduleId]?.unlocked) {
      const refused = buyModule(ref.moduleId);
      if (refused) { setNotice(refused); return; }
    }
    if (isPlayable(ref.block) && !state.blocks[ref.block.id]?.unlocked) {
      const refused = buyBlock(parcours, ref);
      if (refused) { setNotice(refused); return; }
    }
    markOpened(ref.block.id);
    void navigate(`/parcours/${slug}/${ref.moduleId}/${ref.block.id}`);
  };

  const openBlockRef = (ref: BlockRef): void => { openBlock(ref); };
  const onResumeFromAside = openBlock;

  /** Une figure mène à sa page Wikipédia, à défaut à son bloc. */
  const openFigure = (figure: ParcoursFigure): void => {
    if (figure.wiki) {
      void navigate(`/wiki/${figure.wiki.lang}/${encodeURIComponent(figure.wiki.title)}?back=${encodeURIComponent(`/parcours/${slug}/${figure.moduleId}`)}`);
      return;
    }
    const ref = refs.find((item) => item.block.id === figure.blockId);
    if (ref) openBlock(ref);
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
            if (view.kind === 'block') void navigate(`/parcours/${slug}/${view.target.moduleId}`);
            else if (view.kind === 'module') void navigate(`/parcours/${slug}`);
            else void navigate('/parcours');
          }}
        >
          ‹
        </button>
        <div className={styles['headerText']}>
        <nav className={styles['crumbs']} aria-label="Fil d’Ariane">
          <button type="button" className={styles['crumbLink']} onClick={() => { void navigate('/parcours'); }}>
            Parcours
          </button>
          <span aria-hidden="true">›</span>
          <button
            type="button"
            className={styles['crumbLink']}
            aria-current={view.kind === 'list' ? 'page' : undefined}
            onClick={() => { void navigate(`/parcours/${slug}`); }}
          >
            {parcours.title}
          </button>
          {view.kind !== 'list' && (
            <>
              <span aria-hidden="true">›</span>
              <button
                type="button"
                className={styles['crumbLink']}
                aria-current={view.kind === 'module' ? 'page' : undefined}
                onClick={() => {
                  const id = view.kind === 'module' ? view.moduleId : view.target.moduleId;
                  void navigate(`/parcours/${slug}/${id}`);
                }}
              >
                {parcours.modules.find((module) => module.id === (view.kind === 'module' ? view.moduleId : view.target.moduleId))?.title ?? ''}
              </button>
            </>
          )}
          {view.kind === 'block' && (
            <>
              <span aria-hidden="true">›</span>
              <span className={styles['crumbCurrent']} aria-current="page">{view.target.block.title}</span>
            </>
          )}
        </nav>
        <h1 className={view.kind === 'list' ? styles['visuallyHidden'] : styles['title']}>
          {view.kind === 'list' ? parcours.title : view.kind === 'module'
            ? (parcours.modules.find((m) => m.id === view.moduleId)?.title ?? parcours.title)
            : view.target.block.title}
          {sealed && <span className={styles['seal']} title="Sceau du parcours"> ✦</span>}
        </h1>
        </div>
        <span className={styles['wallet']} aria-label={`Score ${String(state.balance)} écus`}>
          {state.balance} É
        </span>
      </header>

      <div className={styles['body']} ref={bodyRef}>
        <aside
          className={[styles['sommaire'], navOpen ? '' : styles['sommaireClosed']].filter(Boolean).join(' ')}
          aria-label="Sommaire du parcours"
        >
          <button
            type="button"
            className={styles['sommaireToggle']}
            aria-expanded={navOpen}
            onClick={() => {
              setNavOpen(!navOpen);
              try { localStorage.setItem('vectemporel:sommaire', navOpen ? 'closed' : 'open'); } catch { /* stockage indisponible */ }
            }}
          >
            {navOpen ? 'Masquer le sommaire' : 'Sommaire'}
          </button>
          {navOpen && (
            <ol className={styles['sommaireList']}>
              {parcours.modules.map((module) => {
                const active = view.kind !== 'list'
                  && (view.kind === 'module' ? view.moduleId : view.target.moduleId) === module.id;
                return (
                  <li key={module.id}>
                    <button
                      type="button"
                      className={[styles['sommaireItem'], active ? styles['sommaireItemActive'] : ''].filter(Boolean).join(' ')}
                      aria-current={active ? 'true' : undefined}
                      onClick={() => { openModule(module.id); }}
                    >
                      {module.title}
                    </button>
                    {active && (
                      <ul className={styles['sommaireChapters']}>
                        {module.chapters.map((chapter) => (
                          <li key={chapter.id} className={styles['sommaireChapter']}>
                            {chapter.title}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </aside>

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
              onResume={openBlock}
              onOpen={openModule}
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
              figures={figures}
              onOpenFigure={openFigure}
            />
          )}

          {view.kind === 'block' && (
            <BlockView
              key={view.target.block.id}
              parcours={parcours}
              target={view.target}
              scroller={bodyRef}
              onReading={setReading}
              onReward={setReward}
              onDone={() => {
                const siblings = refs.filter(
                  (r) => r.axisId === view.target.axisId && r.index > view.target.index,
                );
                const target = siblings[0];
                if (!target) {
                  void navigate(`/parcours/${slug}/${view.target.moduleId}`);
                  return;
                }
                openBlock(target);
              }}
            />
          )}
        </div>

        {view.kind === 'list' && (
        <section className={styles['side']}>
          {/* Les totaux (modules, chapitres, heures) vivent déjà dans l'en-tête :
              le rail ne répète que la progression validée. */}
          <p className={styles['meta']}>
            <span>{totalDone} / {stats.playable} blocs validés</span>
            <span>{percent} %</span>
          </p>
          <div className={styles['bar']} aria-hidden="true">
            <div className={styles['barFill']} style={{ width: `${String(percent)}%` }} />
          </div>
          <p className={styles['notice']}>
            Tout se lit gratuitement : modules et blocs s’ouvrent sans condition. Chaque bloc validé
            rapporte {ECONOMY.blockReward} É — les écus sont un score, pas un péage. Un échec ne
            coûte rien et les tentatives sont illimitées.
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
                if (window.confirm('Réinitialiser la progression et le score de ce parcours ?')) {
                  resetProgress();
                  setReward(null);
                  setPending(null);
                  void navigate(`/parcours/${slug}`);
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

      <nav className={styles['mobileNav']} aria-label="Navigation rapide">
        <button
          type="button"
          className={styles['mobileNavItem']}
          onClick={() => { void navigate(`/parcours/${slug}`); }}
        >
          Parcours
        </button>
        <button
          type="button"
          className={styles['mobileNavItem']}
          onClick={() => {
            const target = document.querySelector('[aria-label="Repères et œuvres de la période"]');
            if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            else void navigate(`/parcours/${slug}`);
          }}
        >
          Repères
        </button>
        <button
          type="button"
          className={styles['mobileNavItem']}
          onClick={() => {
            const target = document.querySelector('[aria-label="Boutique"]');
            if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            else void navigate(`/parcours/${slug}`);
          }}
        >
          Carnet
        </button>
      </nav>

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

/**
 * « Repères & œuvres » : une seule section, pilotée par la période.
 *
 * Les figures et les recommandations parlent de la même période : les séparer
 * en deux longues listes obligeait à faire défiler tout le parcours deux fois.
 */
function ReperesSection({ slug, moduleId, moduleTitle, figures, onOpenFigure }: {
  slug: string;
  moduleId: string;
  moduleTitle: string;
  figures: ParcoursFigure[];
  onOpenFigure: (figure: ParcoursFigure) => void;
}): ReactElement {
  const navigate = useNavigate();
  const [works, setWorks] = useState<FurtherModule | null>(null);
  const [failed, setFailed] = useState(false);
  // Douze visages suffisent à saisir une période ; le reste à la demande.
  const [allFigures, setAllFigures] = useState(false);

  useEffect(() => {
    const guard = { cancelled: false };
    void (async () => {
      try {
        const url = new URL(`parcours/${slug}/further/${moduleId}.json`, document.baseURI).toString();
        const response = await fetch(url);
        if (!response.ok) throw new Error(String(response.status));
        const json = (await response.json()) as FurtherModule;
        if (!guard.cancelled) { setWorks(json); setFailed(false); }
      } catch {
        if (!guard.cancelled) { setWorks(null); setFailed(true); }
      }
    })();
    return () => { guard.cancelled = true; };
  }, [moduleId, slug]);

  const back = `/parcours/${slug}/${moduleId}`;

  const wikiHref = (wiki: { lang: string; title: string } | undefined): string | null =>
    (wiki ? `/wiki/${wiki.lang}/${encodeURIComponent(wiki.title)}?back=${encodeURIComponent(back)}` : null);

  const renderWork = (work: FurtherWork, book: boolean): ReactElement => {
    const wiki = wikiHref(work.wiki ?? undefined);
    const external = book
      ? [{ label: 'Open Library', url: work.url ?? '' }]
      : [
        ...(work.publicDetail ? [{ label: `AlloCiné — ${String(work.publicDetail.note)}/5${work.publicDetail.votes ? ` (${String(work.publicDetail.votes)} avis)` : ''}`, url: work.publicDetail.url }] : []),
        ...(work.wikidata ? [{ label: 'Wikidata', url: work.wikidata }] : []),
      ];
    return (
      <li key={`${work.titre}-${String(work.annee ?? '')}`} className={styles['furtherWork']}>
        <span className={styles['furtherTitle']}>
          {wiki ? (
            <button
              type="button"
              className={styles['titleLink']}
              onClick={() => { void navigate(wiki); }}
            >
              {work.titre}{work.annee ? ` (${String(work.annee)})` : ''}
            </button>
          ) : (
            <>{work.titre}{work.annee ? ` (${String(work.annee)})` : ''}</>
          )}
        </span>
        <span className={styles['furtherMeta']}>
          {book ? (work.auteur ?? '') : [work.realisateur, work.pays].filter(Boolean).join(' · ')}
          {work.score !== null ? ` — ${String(work.score)}/5` : ''}
          {work.publicDetail ? ` · public ${String(work.publicDetail.note)}/5` : ''}
          {book && work.traductionFr ? ' · traduction française' : ''}
        </span>
        {(external.length > 0 || work.exactitude) && (
          <span className={styles['workLinks']}>
            {external.filter((link) => link.url).map((link) => (
              <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">{link.label}</a>
            ))}
            {work.exactitude && (
              <a href={work.exactitude.url} target="_blank" rel="noopener noreferrer">Véracité historique</a>
            )}
          </span>
        )}
        {work.exactitude && (
          <details className={styles['furtherQuote']}>
            <summary>Ce que dit la critique</summary>
            <p>« {work.exactitude.citation} »</p>
          </details>
        )}
      </li>
    );
  };

  const shown = allFigures ? figures : figures.slice(0, 12);

  return (
    <section className={styles['reperes']} aria-label="Repères et œuvres de la période">
      <h2 className={styles['sectionTitle']}>Repères &amp; œuvres · {moduleTitle}</h2>
      <p className={styles['sectionHint']}>
        Les visages de la période, puis les films et les livres qui la racontent.
      </p>

      <div className={styles['reperesBody']}>
        <div className={styles['reperesCol']}>
          <h3 className={styles['colTitle']}>Figures ({figures.length})</h3>
          {figures.length === 0 ? (
            <p className={styles['empty']}>Aucune figure nommée dans les articles de cette période.</p>
          ) : (
            <ul className={styles['figureList']}>
              {shown.map((figure) => {
                const href = wikiHref(figure.wiki ?? undefined);
                return (
                  <li key={`${figure.blockId}::${figure.name}`}>
                    <button
                      type="button"
                      className={styles['figureRow']}
                      onClick={() => {
                        if (href) void navigate(href);
                        else onOpenFigure(figure);
                      }}
                    >
                      <span className={styles['figureName']}>{figure.name}</span>
                      <span className={styles['figureRole']}>{figure.role}</span>
                      <span className={styles['figureMeta']}>
                        {href ? 'Wikipédia' : 'Voir le bloc'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {figures.length > 12 && !allFigures && (
            <button type="button" className={styles['chip']} onClick={() => { setAllFigures(true); }}>
              Voir les {figures.length} figures
            </button>
          )}
        </div>

        <div className={styles['reperesCol']}>
          {failed && <p className={styles['empty']}>Pas encore de sélection pour cette période.</p>}
          {!failed && !works && <p className={styles['empty']}>Chargement…</p>}
          {works && (
            <>
              <h3 className={styles['colTitle']}>Films et séries ({works.films.length})</h3>
              {works.films.length === 0 ? (
                <p className={styles['empty']}>Aucun film vérifiable sur cette période.</p>
              ) : (
                <ul className={styles['furtherWorks']}>{works.films.map((work) => renderWork(work, false))}</ul>
              )}
              <h3 className={styles['colTitle']}>Livres ({works.livres.length})</h3>
              <ul className={styles['furtherWorks']}>{works.livres.map((work) => renderWork(work, true))}</ul>
              <p className={styles['methode']}>{works.methode}</p>
            </>
          )}
        </div>
      </div>
    </section>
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
        <span>score {balance} É</span>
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
                  <UnlockIcon size={13} className={styles['iconBuy']} />
                  {progressModuleUnlocked ? 'ouvert' : 'commencer'}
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
  /** Figures de la période et leur ouverture (page wiki ou bloc). */
  figures: ParcoursFigure[];
  onOpenFigure: (figure: ParcoursFigure) => void;
}

function ModuleView({ parcours, moduleId, refs, progress, state, onOpenBlock, figures, onOpenFigure }: ModuleViewProps): React.ReactElement {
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
                const playable = isPlayable(block);
                return (
                  <button
                    key={block.id}
                    type="button"
                    className={styles['blockRow']}
                    disabled={!playable}
                    onClick={() => { onOpenBlock(ref); }}
                    title={playable ? block.objective : 'Aucun quizz validé pour ce bloc'}
                  >
                    <span className={styles['status']} aria-hidden="true">
                      {validated
                        ? <CheckIcon size={15} className={styles['iconOk']} />
                        : playable
                          ? <UnlockIcon size={15} className={styles['iconBuy']} />
                          : <span className={styles['dotOff']} />}
                    </span>
                    <span>{block.title}</span>
                    {validated && (
                      <span className={styles['blockTime']}>
                        {best}/{String(block.quizLength ?? 10)}
                      </span>
                    )}
                    {!validated && (
                      <span className={styles['blockTime']}>
                        {playable ? 'commencer' : 'indisponible'}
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
        L’ordre est une indication, pas un verrou : chaque bloc s’ouvre gratuitement, dans l’ordre
        que vous voulez.
      </p>
      <p className={styles['notice']}>
        {progress.perModule.get(module.id)?.done ?? 0} / {progress.perModule.get(module.id)?.total ?? 0} blocs validés.
      </p>

      <ReperesSection
        slug={parcours.slug}
        moduleId={module.id}
        moduleTitle={module.title}
        figures={figures.filter((figure) => figure.moduleId === module.id)}
        onOpenFigure={onOpenFigure}
      />
    </>
  );
}

interface Correction {
  question: string;
  options: string[];
  correct: number;
  picked: number | null;
  evidence: string;
  why: Record<string, string>;
  figure?: { name: string; role: string };
}

interface BlockViewProps {
  parcours: Parcours;
  target: BlockRef;
  /** Conteneur défilant de la page, où vit la position de lecture. */
  scroller: React.RefObject<HTMLDivElement | null>;
  /** Ratio de lecture courant, pour la barre du bas. */
  onReading: (ratio: number) => void;
  /** Ouvre une image de l'article dans la visionneuse. */
  onDone: (next: boolean) => void;
  onReward: (reward: {
    title: string; score: number; lines: RewardLine[]; success: boolean;
    passScore: number;
    next?: (() => void) | undefined;
  }) => void;
}

function BlockView({ parcours, target, scroller, onReading, onDone, onReward }: BlockViewProps): React.ReactElement {
  const block: ParcoursBlock = target.block;
  const [article, setArticle] = useState<PackArticle | null>(null);
  /** Repli : page Wikipédia en ligne quand le paquet local n'existe pas encore. */
  const [legacy, setLegacy] = useState<BlockArticle | null>(null);
  const [quiz, setQuiz] = useState<Quiz | null>(block.quiz ?? null);
  const [session, setSession] = useState<QuizSession | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [result, setResult] = useState<{ score: number; earned: number } | null>(null);
  /** Erreurs de la dernière tentative : chaque option est expliquée. */
  const [corrections, setCorrections] = useState<Correction[]>([]);
  const [attempt, setAttempt] = useState(0);

  const submit = useParcoursStore((s) => s.attempt);
  const recordAnswers = useParcoursStore((s) => s.recordAnswers);

  useEffect(() => {
    const guard = { cancelled: false };
    void (async () => {
      const loaded = await loadPackArticle(parcours.slug, block.id);
      if (!guard.cancelled) setArticle(loaded);
      if (!loaded) {
        const online = await loadBlockArticle(block.lang, block.title);
        if (!guard.cancelled) setLegacy(online);
      }
    })();
    return () => { guard.cancelled = true; };
  }, [parcours.slug, block.id, block.lang, block.title]);

  // Le quizz est servi à part : on ne le télécharge qu'à l'ouverture du bloc.
  useEffect(() => {
    if (block.quiz || !block.quizFile) return;
    const quizFile = block.quizFile;
    const guard = { cancelled: false };
    void (async () => {
      try {
        const url = new URL(`parcours/${parcours.slug}/quiz/${quizFile}`, document.baseURI);
        // Sans cette empreinte, un quizz corrigé resterait servi depuis le cache
        // HTTP du navigateur après une republication.
        url.searchParams.set('v', String(parcours.version));
        const response = await fetch(url);
        if (!response.ok) return;
        const data = (await response.json()) as Quiz;
        if (!guard.cancelled) setQuiz(data);
      } catch {
        // Pas de quizz : l'écran proposera seulement la lecture.
      }
    })();
    return () => { guard.cancelled = true; };
  }, [block.quiz, block.quizFile, parcours.slug, parcours.version]);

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

    setCorrections(wrong.flatMap((index) => {
      const question = session.questions[index];
      if (!question) return [];
      return [{
        question: question.question,
        options: [...question.options],
        correct: question.correct,
        picked: answers[index] ?? null,
        evidence: question.evidence,
        why: question.why ?? {},
        ...(question.figure ? { figure: question.figure } : {}),
      }];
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
        <div className={[styles['article'], 'prose'].filter(Boolean).join(' ')} lang="fr">
          {article.translated && (
            <p className={styles['notice']}>
              Traduit du {article.lang} —{' '}
              <a href={article.url} target="_blank" rel="noopener noreferrer">
                article d’origine
              </a>
            </p>
          )}
          {article.blocks.map((section, index) => {
            const key = String(index);
            if (section.h) return <h2 key={key}>{section.h}</h2>;
            if (section.p) return <p key={key}>{section.p}</p>;
            if (section.list) {
              return (
                <ul key={key}>
                  {section.list.map((entry) => <li key={entry}>{entry}</li>)}
                </ul>
              );
            }
            if (section.html) {
              return <div key={key} dangerouslySetInnerHTML={{ __html: section.html }} />;
            }
            return null;
          })}
        </div>
      ) : legacy ? (
        <div
          className={[styles['article'], 'prose'].filter(Boolean).join(' ')}
          lang={legacy.lang}
          dangerouslySetInnerHTML={{ __html: legacy.html }}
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
                  {item.figure && (
                    <p className={styles['figure']}>
                      <span className={styles['figureBadge']}>Figure</span>{' '}
                      <strong>{item.figure.name}</strong>
                      {item.figure.role ? ` — ${item.figure.role}` : ''}
                    </p>
                  )}
                  <ul className={styles['correctionOptions']}>
                    {item.options.map((option, index) => {
                      const good = index === item.correct;
                      const chosen = index === item.picked;
                      return (
                        <li
                          key={option}
                          className={[
                            styles['correctionOption'],
                            good ? styles['correctionGood'] : '',
                            chosen && !good ? styles['correctionBad'] : '',
                          ].filter(Boolean).join(' ')}
                        >
                          <span className={styles['correctionMark']} aria-hidden="true">
                            {good ? '✓' : chosen ? '✗' : '·'}
                          </span>
                          <span>
                            {option}
                            {chosen && !good ? ' (votre réponse)' : ''}
                          </span>
                          {item.why[option] && <small>{item.why[option]}</small>}
                        </li>
                      );
                    })}
                  </ul>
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
