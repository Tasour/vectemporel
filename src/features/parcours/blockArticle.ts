/**
 * Lecture d'un bloc de cours : la page Wikipédia, nettoyée, mise en cache.
 *
 * On ne réutilise pas le lecteur de lieux : un bloc de cours n'est pas un
 * lieu, et son contenu doit rester **en français** (c'est la langue du cours),
 * sans traduction à l'écran.
 */
import { sanitizeHtml } from '../placeTimeline/sanitizeHtml';

/**
 * Rendu de secours : le texte de l'article en paragraphes.
 *
 * L'API `parse` renvoie le HTML complet mais elle est vite limitée en débit.
 * `prop=extracts&explaintext` donne le texte brut, autorise CORS (`origin=*`)
 * et reste disponible : mieux vaut un article sans mise en forme qu'un écran
 * vide.
 */
async function loadRawFallback(lang: string, title: string, pageUrl: string): Promise<BlockArticle | null> {
  try {
    const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
    url.searchParams.set('action', 'query');
    url.searchParams.set('format', 'json');
    url.searchParams.set('origin', '*');
    url.searchParams.set('redirects', '1');
    url.searchParams.set('prop', 'extracts');
    url.searchParams.set('explaintext', '1');
    url.searchParams.set('exlimit', '1');
    url.searchParams.set('titles', title);
    const response = await fetch(url);
    if (!response.ok) return null;
    const data = (await response.json()) as {
      query?: { pages?: Record<string, { extract?: string }> };
    };
    const pages = data.query?.pages ?? {};
    const extract = Object.values(pages)[0]?.extract;
    if (!extract || extract.length < 200) return null;
    const html = extract
      .split(/\n\s*\n/u)
      .map((block) => block.replace(/\s+/gu, ' ').trim())
      .filter((block) => block.length > 40)
      .map((block) => `<p>${escapeHtml(block)}</p>`)
      .join('');
    return { title, lang, url: pageUrl, html };
  } catch {
    return null;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;');
}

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

    const pageUrl = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /gu, '_'))}`;
    const response = await fetch(url);
    if (response.ok) {
      const data = (await response.json()) as { parse?: { text?: { '*': string } } };
      const raw = data.parse?.text?.['*'];
      if (raw) {
        // Les feuilles de style embarquées par Wikipédia sortent en texte brut
        // dans le rendu : on les retire avant l'assainissement.
        const cleaned = raw
          .replace(/<style[\s\S]*?<\/style>/giu, '')
          .replace(/<link[^>]*>/giu, '');
        const article: BlockArticle = { title, lang, url: pageUrl, html: sanitizeHtml(cleaned) };
        memory.set(key, article);
        return article;
      }
    }

    // L'API `parse` est limitée en débit : on retombe sur le wikitexte brut,
    // rendu en paragraphes lisibles, plutôt que d'afficher un écran vide.
    const fallback = await loadRawFallback(lang, title, pageUrl);
    if (fallback) memory.set(key, fallback);
    return fallback;
  } catch {
    return null;
  }
}
