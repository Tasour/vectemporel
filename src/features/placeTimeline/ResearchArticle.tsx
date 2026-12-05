/**
 * Rendu d'un article du corpus : blocs structurés (titres, paragraphes, liens,
 * images, listes), traduits en français quand la source est dans une autre
 * langue.
 *
 * Aucun HTML n'est injecté : chaque bloc devient un composant React, les liens
 * ouvrent un nouvel onglet et les images viennent du CDN Wikimedia.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import styles from './ResearchArticle.module.css';
import { hardenLinks, sanitizeHtml } from './sanitizeHtml';
import { useArticleTranslation } from './useArticleTranslation';
import { cacheArticleImages } from './offlineImages';
import { getCorpusVersion } from './researchPack';
import type { FrenchAlternative, ResearchBlock, ResearchEvent, ResearchSection, ResearchSource, ResearchStats } from './researchPack';

export interface ResearchArticleProps {
  title: string;
  /** Titre dans la langue de l'article source, affiché en petit. */
  titleAlt?: string;
  /** Identifiant de cache (slug du fichier corpus). */
  slug?: string;
  /** Langue de l'article source : la traduction ne s'applique pas au français. */
  sourceLang?: string;
  intro?: string;
  sections?: ResearchSection[];
  blocks?: ResearchBlock[];
  /** Corps d'article assaini (corpus v3). */
  html?: string;
  events?: ResearchEvent[];
  wiki?: { url: string; license: string; title: string };
  source?: ResearchSource;
  translated?: boolean;
  truncated?: boolean;
  approximate?: boolean;
  frenchAlternative?: FrenchAlternative;
  stats?: ResearchStats;
  /** Date de génération du corpus, pour que la fraîcheur soit visible. */
  corpusDate?: string;
}

export function ResearchArticle({
  title,
  titleAlt,
  slug,
  sourceLang,
  intro,
  sections,
  blocks,
  html,
  events,
  wiki,
  source,
  translated,
  truncated,
  approximate,
  frenchAlternative,
  stats,
  corpusDate,
}: ResearchArticleProps): React.JSX.Element {
  // `stats` décrit le poids du contenu source ; affiché en pied d'article.
  const meta = stats ? `${String(stats.chars)} caractères · ${String(stats.images)} images · ${String(stats.tables)} tableaux` : null;
  const sectionCount = html
    ? undefined
    : blocks
      ? blocks.filter((block) => block.t === 'h2').length
      : sections?.length ?? 0;
  const eventCount = events?.length ?? 0;
  const langName = sourceLang ?? source?.lang ?? (translated ? '??' : 'fr');

  return (
    <article className={styles['article']} data-testid="research-article">
      <header className={styles['head']}>
        <h2>
          {title}
          {titleAlt && titleAlt !== title && (
            <span className={styles['titleAlt']} lang={langName}>
              {titleAlt}
            </span>
          )}
        </h2>
        {source?.url && (
          <p className={styles['provenance']} data-testid="research-provenance">
            {source.choice === 'longest' && source.candidates
              ? `Version la plus complète parmi ${String(source.candidates)} langues · article en ${LANG_NAMES[langName] ?? langName}`
              : `Article en ${LANG_NAMES[langName] ?? langName}`}
            {langName !== 'fr' ? ' · traduit à l’écran' : ''}
            {' · '}
            <a href={source.url} target="_blank" rel="noopener noreferrer">
              lire l’original
            </a>
          </p>
        )}
        <p className={styles['stats']}>
          {sectionCount !== undefined ? `${String(sectionCount)} section${sectionCount > 1 ? 's' : ''}` : ''}
          {eventCount > 0 ? ` · ${String(eventCount)} repère${eventCount > 1 ? 's' : ''} daté${eventCount > 1 ? 's' : ''}` : ''}
          {translated && !source?.url ? ` · traduit de l’article en ${LANG_NAMES[langName] ?? langName}` : ''}
          {approximate ? ' · rapprochement Wikidata approximatif' : ''}
          {truncated ? ' · extrait tronqué' : ''}
        </p>
      </header>

      {frenchAlternative && (
        <p className={styles['alternative']}>
          Un article français existe :{' '}
          <a href={frenchAlternative.url} target="_blank" rel="noopener noreferrer">
            {frenchAlternative.title}
          </a>{' '}
          ({Math.max(1, Math.round((frenchAlternative.bytes ?? 0) / 1024))} Ko contre{' '}
          {Math.max(1, Math.round((source?.bytes ?? 0) / 1024))} Ko à la source).
        </p>
      )}

      {intro?.split('\n\n').map((paragraph, index) => (
        <p key={`intro-${String(index)}`} className={styles['para']}>{paragraph}</p>
      ))}

      {html && <ArticleBody html={html} slug={slug ?? title} sourceLang={langName} />}

      {blocks?.map((block, index) => renderBlock(block, index))}

      {!blocks && sections?.map((section, index) => (
        <section key={`${section.h}-${String(index)}`} className={styles['section']}>
          <h3>{section.h}</h3>
          {section.paras.map((paragraph, position) => (
            <p key={`p-${String(position)}`} className={styles['para']}>{paragraph}</p>
          ))}
        </section>
      ))}

      {events && events.length > 0 && (
        <section className={styles['events']} aria-label="Repères datés">
          <h3>Repères datés</h3>
          <ul>
            {events.map((event) => (
              <li key={`${String(event.year)}-${event.title}`}>
                <b>{formatYear(event.year)}</b>
                <span>{event.title}</span>
                <a href={event.url} target="_blank" rel="noopener noreferrer">source ↗</a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {meta && <p className={styles['sourceStats']}>{meta}</p>}

      <footer className={styles['credit']}>
        <span>Texte extrait de Wikipédia</span>
        <span aria-hidden="true">·</span>
        <a href={source?.url ?? wiki?.url ?? 'https://fr.wikipedia.org'} target="_blank" rel="noopener noreferrer">
          {source?.title ?? wiki?.title ?? 'article source'}
        </a>
        <span aria-hidden="true">·</span>
        <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">
          {wiki?.license ?? 'CC BY-SA 4.0'}
        </a>
        {translated && (
          <>
            <span aria-hidden="true">·</span>
            <span>traduction automatique locale (Argos)</span>
          </>
        )}
        {corpusDate && (
          <>
            <span aria-hidden="true">·</span>
            <span>corpus du {corpusDate}</span>
          </>
        )}
      </footer>
    </article>
  );
}

const LANG_NAMES: Record<string, string> = {
  fr: 'français', en: 'anglais', de: 'allemand', es: 'espagnol', it: 'italien',
  pt: 'portugais', nl: 'néerlandais', pl: 'polonais', ru: 'russe', uk: 'ukrainien',
  tr: 'turc', fa: 'persan', ar: 'arabe', he: 'hébreu', el: 'grec', sv: 'suédois',
  da: 'danois', nb: 'norvégien', fi: 'finnois', cs: 'tchèque', hu: 'hongrois',
  ro: 'roumain', ja: 'japonais', zh: 'chinois', ko: 'coréen', hi: 'hindi',
  id: 'indonésien', vi: 'vietnamien',
};

function renderBlock(block: ResearchBlock, index: number): React.JSX.Element {
  if (block.t === 'h2') {
    return <h3 key={`h-${String(index)}`} className={styles['sectionTitle']}>{block.text}</h3>;
  }
  if (block.t === 'p') {
    return (
      <p key={`p-${String(index)}`} className={styles['para']}>
        {renderRuns(block.runs)}
      </p>
    );
  }
  if (block.t === 'ul') {
    return (
      <ul key={`ul-${String(index)}`} className={styles['list']}>
        {block.items.map((item, position) => (
          <li key={position}>
            {renderRuns(item)}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <figure key={`img-${String(index)}`} className={styles['figure']}>
      <a href={block.src} target="_blank" rel="noopener noreferrer">
        <img src={block.src} alt={block.alt ?? block.caption ?? ''} loading="lazy" referrerPolicy="no-referrer" />
      </a>
      {block.caption && <figcaption>{block.caption}</figcaption>}
    </figure>
  );
}

/**
 * Corps d'article : HTML assaini, liens et images durcis après montage, puis
 * traduction à l'écran quand la source n'est pas en français.
 */
function ArticleBody({
  html,
  slug,
  sourceLang,
}: {
  html: string;
  slug: string;
  sourceLang: string;
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const safe = useMemo(() => sanitizeHtml(html), [html]);
  const needsTranslation = Boolean(sourceLang && sourceLang !== 'fr');

  useEffect(() => {
    hardenLinks(ref.current);
    setContainer(ref.current);
    // Les images suivent le texte hors ligne : collecte au repos, après
    // l'affichage, pour ne pas retarder la lecture.
    const node = ref.current;
    if (!node) return;
    const urls = [...node.querySelectorAll('img')]
      .map((image) => image.getAttribute('src') ?? '')
      .filter((src) => src.startsWith('https://'));
    if (urls.length === 0) return;
    const idle = typeof requestIdleCallback === 'function'
      ? requestIdleCallback
      : (callback: () => void) => setTimeout(callback, 800);
    const handle = idle(() => { void cacheArticleImages(urls); });
    return () => {
      if (typeof cancelIdleCallback === 'function' && typeof handle === 'number') cancelIdleCallback(handle);
    };
  }, [safe]);

  const translation = useArticleTranslation({
    container,
    html: safe,
    lang: sourceLang,
    slug,
    version: getCorpusVersion(),
    enabled: needsTranslation,
  });

  const label = needsTranslation
    ? translation.status === 'working'
      ? `Traduction en cours — ${String(translation.progress.done)}/${String(translation.progress.total)}`
      : translation.status === 'done'
        ? translation.showSource ? 'Original affiché' : 'Traduit automatiquement · enregistré hors ligne'
        : translation.status === 'blocked'
          ? 'Traduction indisponible pour le moment'
          : translation.status === 'unavailable'
            ? 'Traduction partielle'
            : ''
    : '';

  return (
    <>
      {needsTranslation && label && (
        <div className={styles['translationBar']} data-testid="translation-bar">
          <span>{label}</span>
          {translation.status === 'blocked' && (
            <button type="button" onClick={translation.retry}>Réessayer</button>
          )}
          {translation.status === 'done' && (
            <button type="button" onClick={translation.toggleSource}>
              {translation.showSource ? 'Voir la traduction' : 'Voir l’original'}
            </button>
          )}
        </div>
      )}
      <div
        ref={ref}
        className={[styles['body'], 'prose'].filter(Boolean).join(' ')}
        // La langue pilote la césure : traduit, le texte est français.
        lang={sourceLang === 'fr' ? 'fr' : sourceLang}
        data-testid="research-body"
        // Contenu assaini deux fois : au build, puis ici avec une liste blanche.
        dangerouslySetInnerHTML={{ __html: safe }}
      />
    </>
  );
}

/** Rend des fragments en gardant exactement un espace entre eux. */
function renderRuns(runs: { t: string; href?: string }[]): React.JSX.Element[] {
  return runs.map((run, index) => {
    const text = run.t.trim();
    const needsSpace = index < runs.length - 1;
    if (run.href) {
      return (
        <span key={index}>
          <a href={run.href} target="_blank" rel="noopener noreferrer">{text}</a>
          {needsSpace ? ' ' : ''}
        </span>
      );
    }
    return <span key={index}>{text}{needsSpace ? ' ' : ''}</span>;
  });
}

function formatYear(year: number): string {
  return year < 0 ? `${String(-year)} av. J.-C.` : String(year);
}
