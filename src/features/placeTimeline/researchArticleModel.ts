/**
 * Transformation d'un article du corpus en props de rendu. Séparé du composant
 * pour que le Fast Refresh ne recharge pas tout le module à chaque édition.
 */

import type { EntityResearch, ProvinceResearch } from './researchPack';
import type { ResearchArticleProps } from './ResearchArticle';

export function articleFromProvince(research: ProvinceResearch, corpusDate?: string): ResearchArticleProps {
  return {
    slug: research.slug ?? research.name,
    ...(research.source?.lang ? { sourceLang: research.source.lang } : {}),
    title: research.displayTitle ?? research.source?.title ?? research.wiki?.title ?? research.name,
    ...(research.source?.title && research.source.lang !== 'fr' ? { titleAlt: research.source.title } : {}),
    ...(research.html ? { html: research.html } : {}),
    ...(research.stats ? { stats: research.stats } : {}),
    ...(research.blocks ? { blocks: research.blocks } : {}),
    ...(research.source ? { source: research.source } : {}),
    ...(research.translated ? { translated: true } : {}),
    ...(research.truncated ? { truncated: true } : {}),
    ...(research.frenchAlternative ? { frenchAlternative: research.frenchAlternative } : {}),
    ...(research.intro ? { intro: research.intro } : {}),
    ...(research.sections ? { sections: research.sections } : {}),
    ...(research.events ? { events: research.events } : {}),
    ...(research.wiki ? { wiki: research.wiki } : {}),
    ...(research.resolution === 'approximate' ? { approximate: true } : {}),
    ...(corpusDate ? { corpusDate } : {}),
  };
}

export function articleFromEntity(research: EntityResearch, corpusDate?: string): ResearchArticleProps {
  return {
    slug: `${research.kind}-${research.id}`,
    ...(research.source?.lang ? { sourceLang: research.source.lang } : {}),
    title: research.displayTitle ?? research.source?.title ?? research.label ?? research.wiki?.title ?? research.name,
    ...(research.source?.title && research.source.lang !== 'fr' ? { titleAlt: research.source.title } : {}),
    ...(research.html ? { html: research.html } : {}),
    ...(research.stats ? { stats: research.stats } : {}),
    ...(research.blocks ? { blocks: research.blocks } : {}),
    ...(research.source ? { source: research.source } : {}),
    ...(research.translated ? { translated: true } : {}),
    ...(research.truncated ? { truncated: true } : {}),
    ...(research.frenchAlternative ? { frenchAlternative: research.frenchAlternative } : {}),
    ...(research.intro ? { intro: research.intro } : {}),
    ...(research.sections ? { sections: research.sections } : {}),
    ...(research.wiki ? { wiki: research.wiki } : {}),
    ...(corpusDate ? { corpusDate } : {}),
  };
}
