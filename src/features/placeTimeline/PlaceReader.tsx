/**
 * Lecteur intégré : la frise et la page Wikipédia s'ouvrent dans une fenêtre
 * de l'onglet, jamais dans un nouvel onglet (motif Noeta).
 *
 * Onglets « Frise » et « Wikipédia » : cliquer un item de la frise ouvre son
 * entité dans le second onglet sans perdre le premier.
 *
 * La prose vient du corpus local (`research/`), donc l'affichage ne dépend pas
 * du cadrage d'un site tiers et fonctionne hors ligne.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './PlaceReader.module.css';
import { usePlaceReaderStore, type ReaderTarget } from './placeReaderStore';
import { buildPlacePayloadFor } from './openPlaceTimeline';
import { useTimelineStore } from '../../stores/timelineStore';
import { useMapStore } from '../../stores/mapStore';
import { useTrailStore } from '../navigation/trailStore';
import type { PlacePayload } from './placeModel';
import {
  getEntityResearch,
  getEntityVerdict,
  getProvinceResearch,
  getProvinceVerdict,
  loadResearchManifest,
} from './researchPack';
import { fetchLiveArticle, type LiveArticle } from './liveArticle';
import { ResearchArticle, type ResearchArticleProps } from './ResearchArticle';
import { articleFromEntity, articleFromProvince } from './researchArticleModel';
import { resolveEntityTarget, resolveProvinceTitle, type WikiTarget } from './wikiTarget';
import type { AreaColorDimension } from '../../stores/mapStore';

const FOCUSABLE = 'a[href], button:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

type EntityDimension = Exclude<AreaColorDimension, 'population'>;

interface EntityView {
  dimension: EntityDimension;
  id: string;
  name: string;
  enwikiSlug?: string;
}

export function PlaceReader(): React.JSX.Element | null {
  const target = usePlaceReaderStore((state) => state.target);
  const tab = usePlaceReaderStore((state) => state.tab);
  const close = usePlaceReaderStore((state) => state.close);

  if (!target) return null;
  // La clé remonte le lecteur quand on demande un autre onglet : l'état interne
  // repart de la demande, sans effet de synchronisation.
  const key = `${target.kind}:${target.name}:${tab ?? 'defaut'}`;
  return <ReaderShell key={key} target={target} onClose={close} />;
}

interface ReaderShellProps {
  target: ReaderTarget;
  onClose: () => void;
}

function ReaderShell({ target, onClose }: ReaderShellProps): React.JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const requestedTab = usePlaceReaderStore((state) => state.tab);
  const [tab, setTab] = useState<'frise' | 'wiki'>(
    requestedTab ?? (target.kind === 'entity' ? 'wiki' : 'frise'),
  );
  const [entityView, setEntityView] = useState<EntityView | null>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const nodes = dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!nodes?.length) return;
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

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previous?.focus();
    };
  }, [onClose]);

  // Un item de la frise demande l'ouverture de son entité : on bascule
  // d'onglet au lieu de remplacer la frise.
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const data = event.data as
        | { type?: string; name?: string; wiki?: string; dimension?: string; id?: string; year?: number }
        | null;
      // La frise demande la carte : on ferme le lecteur, on cale l'année et on
      // cadre l'entité cliquée — c'est le geste « voir cet endroit ».
      if (data?.type === 'vectemporel:focus-map' && data.name) {
        const allowedDims: EntityDimension[] = ['ruler', 'culture', 'religion', 'religionGeneral'];
        const dimension = data.dimension && allowedDims.includes(data.dimension as EntityDimension)
          ? (data.dimension as EntityDimension)
          : 'ruler';
        const year = typeof data.year === 'number' ? data.year : useTimelineStore.getState().selectedYear;
        useTimelineStore.getState().setYear(year);
        useTimelineStore.getState().requestCenterOnYear(year);
        useTrailStore.getState().push({
          label: `${data.name} · carte`,
          year,
          camera: null,
          reader: null,
        });
        onClose();
        const entityId = data.id;
        if (entityId && dimension !== 'religionGeneral') {
          // La carte doit d'abord disposer des données de la nouvelle année :
          // on réessaie tant que l'année n'est pas appliquée (8 × 150 ms max).
          let tries = 0;
          const fit = (): void => {
            tries += 1;
            const map = useMapStore.getState();
            const applied = useTimelineStore.getState().selectedYear === year;
            if (applied && map.currentAreaData) {
              map.calculateEntityOutline(entityId, dimension);
              map.fitToEntityOutline(60);
              return;
            }
            if (tries < 8) window.setTimeout(fit, 150);
          };
          window.setTimeout(fit, 200);
        }
        return;
      }
      // Voyage dans le temps : déplacer le curseur de la frise change l'année
      // de la carte derrière le lecteur.
      if (data?.type === 'vectemporel:cursor' && typeof data.year === 'number') {
        useTimelineStore.getState().setYear(Math.round(data.year));
        return;
      }
      if (data?.type !== 'vectemporel:open-entity' || !data.name) return;
      const allowed: EntityDimension[] = ['ruler', 'culture', 'religion', 'religionGeneral'];
      const dimension = data.dimension && allowed.includes(data.dimension as EntityDimension)
        ? (data.dimension as EntityDimension)
        : 'ruler';
      setEntityView({
        dimension,
        id: data.id ?? data.name,
        name: data.name,
        ...(data.wiki ? { enwikiSlug: data.wiki } : {}),
      });
      setTab('wiki');
    };
    window.addEventListener('message', onMessage);
    return () => { window.removeEventListener('message', onMessage); };
  }, [onClose]);

  // Onglets dès qu'une frise est possible : une entité ouverte depuis une
  // étiquette connaît la province qu'elle surplombe.
  const friseProvince = target.kind === 'province' ? target.name : target.province;
  const showTabs = Boolean(friseProvince);
  const heading = tab === 'wiki' && entityView ? entityView.name : target.name;
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceLang, setSourceLang] = useState<string | null>(null);
  const openOriginal = sourceUrl ?? target.wiki?.url;
  const originalLabel = sourceLang && sourceLang !== 'fr'
    ? `Ouvrir l’original (${LANG_LABEL[sourceLang] ?? sourceLang}) ↗`
    : 'Ouvrir l’original ↗';

  return createPortal(
    <div className={styles['backdrop']} data-testid="place-reader">
      <div
        ref={dialogRef}
        className={styles['dialog']}
        role="dialog"
        aria-modal="true"
        aria-labelledby="place-reader-title"
      >
        <header className={styles['bar']}>
          <button
            ref={closeRef}
            type="button"
            className={styles['icon']}
            onClick={onClose}
            aria-label="Fermer"
            data-testid="place-reader-close"
          >
            ✕
          </button>
          <div className={styles['heading']}>
            <span className={styles['eyebrow']}>{target.kind === 'province' ? 'Frise du lieu' : 'Wikipédia'}</span>
            <h2 id="place-reader-title">{heading}</h2>
          </div>
          {openOriginal && (
            <a
              className={styles['original']}
              href={openOriginal}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="place-reader-original"
            >
              {originalLabel}
            </a>
          )}
        </header>

        {showTabs && (
          <div className={styles['tabs']} role="tablist" aria-label="Vues du lieu">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'frise'}
              className={`${styles['tab'] ?? ''} ${tab === 'frise' ? styles['tabActive'] ?? '' : ''}`.trim()}
              onClick={() => { setTab('frise'); }}
              data-testid="reader-tab-frise"
            >
              Frise
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'wiki'}
              className={`${styles['tab'] ?? ''} ${tab === 'wiki' ? styles['tabActive'] ?? '' : ''}`.trim()}
              onClick={() => { setTab('wiki'); }}
              data-testid="reader-tab-wiki"
            >
              Wikipédia
            </button>
          </div>
        )}

        {tab === 'frise' && friseProvince
          ? <ReaderBody key={`frise:${friseProvince}`} target={{ kind: 'province', name: friseProvince, wiki: null }} />
          : (
            <WikiPanel
              onSource={(info) => { setSourceUrl(info.url); setSourceLang(info.lang); }}
              key={entityView
                ? `entity:${entityView.dimension}:${entityView.id}`
                : target.kind === 'entity'
                  ? `entity:${target.dimension}:${target.id ?? target.name}`
                  : `province:${target.name}`}
              target={target}
              entity={entityView ?? (target.kind === 'entity'
                ? {
                  dimension: target.dimension,
                  id: target.id ?? '',
                  name: target.name,
                }
                : null)}
            />
          )}

        <footer className={styles['foot']}>
          <span>Données Chronas</span>
          <span aria-hidden="true">·</span>
          <span>
            Texte Wikipédia sous{' '}
            <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">
              CC BY-SA 4.0
            </a>
          </span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Onglet Wikipédia                                                    */
/* ------------------------------------------------------------------ */

interface WikiPanelProps {
  target: ReaderTarget;
  entity: EntityView | null;
  /** Prévenir l'en-tête de la source réelle (langue et URL d'origine). */
  onSource: (info: { url: string; lang: string }) => void;
}

const LANG_LABEL: Record<string, string> = {
  fr: 'français', en: 'anglais', de: 'allemand', es: 'espagnol', it: 'italien',
  pt: 'portugais', nl: 'néerlandais', ru: 'russe', uk: 'ukrainien', tr: 'turc',
  fa: 'persan', ar: 'arabe', he: 'hébreu', el: 'grec', sv: 'suédois', da: 'danois',
  nb: 'norvégien', fi: 'finnois', cs: 'tchèque', hu: 'hongrois', ro: 'roumain',
  ja: 'japonais', zh: 'chinois', ko: 'coréen', hi: 'hindi', id: 'indonésien', vi: 'vietnamien',
  so: 'somali', be: 'biélorusse', pl: 'polonais',
};

/** Garde de type : la règle type-aware de typescript-eslint perd le narrowing. */
function hasLiveArticle(value: LiveArticle | null): value is LiveArticle {
  return value !== null;
}

function WikiPanel({ target, entity, onSource }: WikiPanelProps): React.JSX.Element {
  const [article, setArticle] = useState<ResearchArticleProps | null>(null);
  const [fallback, setFallback] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const guard = { cancelled: false };
    // Passe par une fonction : l'analyse de flux croit `cancelled` définitif.
    const wasCancelled = (): boolean => guard.cancelled;

    const run = async (): Promise<void> => {
      const manifest = await loadResearchManifest();
      const corpusDate = manifest?.builtAt ? new Date(manifest.builtAt).toLocaleDateString('fr-FR') : undefined;
      // Entité : corpus d'abord, sinon lien Wikipédia direct.
      if (entity) {
        // L'entité peut être désignée par son identifiant Chronas ou par son
        // nom (français) : la résolution essaie les deux, puis les alias.
        const research = await getEntityResearch(entity.dimension, entity.id, entity.name);
        if (wasCancelled()) return;
        if (research) {
          setArticle(articleFromEntity(research, corpusDate));
          if (research.source?.url) onSource({ url: research.source.url, lang: research.source.lang });
          return;
        }
        // Le corpus a vérifié qu'aucune page n'existe : on s'arrête là plutôt
        // que de proposer une page encadrée au hasard.
        if (await getEntityVerdict(entity.dimension, entity.id, entity.name) === 'empty') {
          if (wasCancelled()) return;
          setFailed(true);
          return;
        }
        try {
          const wiki = await resolveEntityTarget({
            name: entity.name,
            ...(entity.enwikiSlug ? { enwikiSlug: entity.enwikiSlug } : {}),
          });
          setFallback(wiki.url);
        } catch {
          setFailed(true);
        }
        return;
      }

      // Province : corpus d'abord, sinon lien fourni par l'appelant.
      const research = await getProvinceResearch(target.name);
      if (wasCancelled()) return;
      if (research) {
        setArticle(articleFromProvince(research, corpusDate));
        if (research.source?.url) onSource({ url: research.source.url, lang: research.source.lang });
        return;
      }
      if (await getProvinceVerdict(target.name) === 'empty') {
        if (wasCancelled()) return;
        setFailed(true);
        return;
      }
      // Corpus muet : on va chercher l'article dans la langue du pays, et la
      // traduction se fait à l'écran comme pour le corpus.
      const live: LiveArticle | null = await fetchLiveArticle(target.name);
      if (wasCancelled()) return;
      if (hasLiveArticle(live)) {
        setArticle({
          slug: `live:${live.lang}:${live.title}`,
          title: target.name,
          titleAlt: live.title,
          html: live.html,
          sourceLang: live.lang,
          source: {
            lang: live.lang,
            title: live.title,
            url: live.url,
            choice: live.choice,
            candidates: live.candidates,
          },
        });
        onSource({ url: live.url, lang: live.lang });
        return;
      }
      try {
        const resolved: WikiTarget | null = target.wiki ?? await resolveProvinceTitle(target.name);
        if (resolved === null) setFailed(true);
        else setFallback(resolved.url);
      } catch {
        setFailed(true);
      }
    };

    void run();
    return () => { guard.cancelled = true; };
  }, [target, entity, onSource]);

  if (article) return <ResearchArticle {...article} />;

  if (fallback) {
    return (
      <div className={styles['body']}>
        <p className={styles['notice']} role="status">
          Article non présent dans le corpus local — page Wikipédia encadrée.
        </p>
        <iframe
          className={styles['frame']}
          src={fallback}
          title={`Wikipédia — ${target.name}`}
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms"
          referrerPolicy="no-referrer"
        />
      </div>
    );
  }

  return (
    <div className={styles['body']}>
      <p className={styles['status']} role="status" data-testid="reader-verdict">
        {failed
          ? `Aucune page Wikipédia n’existe dans aucune langue pour « ${target.name} » — vérifié.`
          : 'Recherche de l’article dans toutes les langues…'}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Onglet Frise                                                        */
/* ------------------------------------------------------------------ */

function ReaderBody({ target }: { target: ReaderTarget }): React.JSX.Element {
  const year = useTimelineStore((state) => state.selectedYear);
  const [payload, setPayload] = useState<PlacePayload | null>(null);
  const [failed, setFailed] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (target.kind !== 'province') return undefined;
    const guard = { cancelled: false };
    // Passe par une fonction : l'analyse de flux croit `cancelled` définitif.
    const wasCancelled = (): boolean => guard.cancelled;
    void buildPlacePayloadFor({ province: target.name, year })
      .then((built) => {
        if (wasCancelled()) return;
        if (built) setPayload(built);
        else setFailed(true);
      })
      .catch(() => {
        if (!wasCancelled()) setFailed(true);
      });
    return () => { guard.cancelled = true; };
  }, [target, year]);

  useEffect(() => {
    if (!payload) return;
    frameRef.current?.contentWindow?.postMessage({ type: 'vectemporel:place-payload', payload }, '*');
  }, [payload]);

  const sendPayload = useCallback(() => {
    if (!payload) return;
    frameRef.current?.contentWindow?.postMessage({ type: 'vectemporel:place-payload', payload }, '*');
  }, [payload]);

  const frameSrc = new URL('lieu/index.html', document.baseURI).toString();
  const loading = !payload && !failed;

  return (
    <div className={styles['body']}>
      {loading && <p className={styles['status']} role="status">Construction de la frise…</p>}
      {failed && <p className={styles['status']} role="status">Aucune donnée pour cette province.</p>}
      <iframe
        ref={frameRef}
        className={styles['frame']}
        src={frameSrc}
        title={`Frise — ${target.name}`}
        onLoad={sendPayload}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
      />
    </div>
  );
}
