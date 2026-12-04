/**
 * Lecture d'un bloc de cours : la page Wikipédia, nettoyée, mise en cache.
 *
 * On ne réutilise pas le lecteur de lieux : un bloc de cours n'est pas un
 * lieu, et son contenu doit rester **en français** (c'est la langue du cours),
 * sans traduction à l'écran.
 */
import { sanitizeHtml } from '../placeTimeline/sanitizeHtml';

export interface BlockArticle {
  title: string;
  lang: string;
  /** URL de la page d'origine, pour l'attribution CC BY-SA. */
  url: string;
  /** HTML assaini, prêt à être injecté. */
  html: string;
}

const memory = new Map<string, BlockArticle>();

function cacheKey(lang: string, title: string): string {
  return `${lang}:${title}`;
}

/** Charge une page et la nettoie ; `null` si elle est indisponible. */
export async function loadBlockArticle(lang: string, title: string): Promise<BlockArticle | null> {
  const key = cacheKey(lang, title);
  const hit = memory.get(key);
  if (hit) return hit;

  try {
    const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
    url.searchParams.set('action', 'parse');
    url.searchParams.set('format', 'json');
    url.searchParams.set('origin', '*');
    url.searchParams.set('redirects', '1');
    url.searchParams.set('prop', 'text');
    url.searchParams.set('page', title);

    const response = await fetch(url);
    if (!response.ok) return null;
    const data = (await response.json()) as { parse?: { text?: { '*': string } } };
    const raw = data.parse?.text?.['*'];
    if (!raw) return null;

    const article: BlockArticle = {
      title,
      lang,
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /gu, '_'))}`,
      html: sanitizeHtml(raw),
    };
    memory.set(key, article);
    return article;
  } catch {
    return null;
  }
}
