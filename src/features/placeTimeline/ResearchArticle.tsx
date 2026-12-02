/**
 * Rendu d'un article du corpus : intro, sections, repères datés, attribution.
 * Tout vient du texte extrait de Wikipédia (CC BY-SA 4.0) — aucune phrase
 * n'est ajoutée par l'application.
 */

import styles from './ResearchArticle.module.css';
import type { ResearchEvent, ResearchSection } from './researchPack';

export interface ResearchArticleProps {
  title: string;
  intro?: string;
  sections?: ResearchSection[];
  events?: ResearchEvent[];
  wiki?: { url: string; license: string; title: string };
  approximate?: boolean;
  stats?: { sections: number; events: number };
  /** Date de génération du corpus, pour que la fraîcheur soit visible. */
  corpusDate?: string;
}

export function ResearchArticle({
  title,
  intro,
  sections,
  events,
  wiki,
  approximate,
  stats,
  corpusDate,
}: ResearchArticleProps): React.JSX.Element {
  const sectionCount = stats?.sections ?? sections?.length ?? 0;
  const eventCount = stats?.events ?? events?.length ?? 0;

  return (
    <article className={styles['article']} data-testid="research-article">
      <header className={styles['head']}>
        <h2>{title}</h2>
        <p className={styles['stats']}>
          {sectionCount} section{sectionCount > 1 ? 's' : ''}
          {eventCount > 0 ? ` · ${String(eventCount)} repère${eventCount > 1 ? 's' : ''} daté${eventCount > 1 ? 's' : ''}` : ''}
          {approximate ? ' · rapprochement Wikidata approximatif' : ''}
        </p>
      </header>

      {intro?.split('\n\n').map((paragraph, index) => (
        <p key={`intro-${String(index)}`} className={styles['para']}>{paragraph}</p>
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

      {sections?.map((section, index) => (
        <section key={`${section.h}-${String(index)}`} className={styles['section']}>
          <h3>{section.h}</h3>
          {section.paras.map((paragraph, position) => (
            <p key={`p-${String(position)}`} className={styles['para']}>{paragraph}</p>
          ))}
        </section>
      ))}

      <footer className={styles['credit']}>
        <span>Texte extrait de Wikipédia</span>
        <span aria-hidden="true">·</span>
        <a href={wiki?.url ?? 'https://fr.wikipedia.org'} target="_blank" rel="noopener noreferrer">
          {wiki?.title ?? 'article source'}
        </a>
        <span aria-hidden="true">·</span>
        <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">
          {wiki?.license ?? 'CC BY-SA 4.0'}
        </a>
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

function formatYear(year: number): string {
  return year < 0 ? `${String(-year)} av. J.-C.` : String(year);
}
