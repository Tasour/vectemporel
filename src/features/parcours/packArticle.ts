/**
 * Article d'un bloc de parcours, servi depuis le paquet local.
 *
 * Le cours n'affiche plus la page Wikipédia dans sa langue d'origine : le build
 * retient la version la plus fournie toutes langues confondues, la traduit en
 * français et la publie à côté du parcours (`parcours/<slug>/articles/<id>.json`).
 * Le lecteur charge donc un texte français stable — celui sur lequel le quizz a
 * été écrit — et garde le lien vers l'article d'origine pour l'attribution.
 */

export interface PackBlock {
  /** Titre de section, déjà traduit. */
  h?: string;
  /** Paragraphe, déjà traduit. */
  p?: string;
  /** Liste à puces, chaque entrée traduite. */
  list?: string[];
  /** Figure ou tableau d'origine, conservé tel quel. */
  html?: string;
}

export interface PackArticle {
  id: string;
  lang: string;
  title: string;
  frTitle: string | null;
  url: string;
  translated: boolean;
  blocks: PackBlock[];
}

const memory = new Map<string, PackArticle | null>();

export async function loadPackArticle(slug: string, blockId: string): Promise<PackArticle | null> {
  const key = `${slug}/${blockId}`;
  const hit = memory.get(key);
  if (hit !== undefined) return hit;

  try {
    const url = new URL(`parcours/${slug}/articles/${blockId}.json`, document.baseURI);
    const response = await fetch(url);
    if (!response.ok) {
      memory.set(key, null);
      return null;
    }
    const data = (await response.json()) as PackArticle;
    const article: PackArticle = {
      ...data,
      blocks: data.blocks.filter((block) => block.h ?? block.p ?? block.html ?? block.list),
    };
    memory.set(key, article);
    return article;
  } catch {
    memory.set(key, null);
    return null;
  }
}
