/**
 * Page wiki générique : une personne, un film, un livre.
 *
 * Elle réutilise la lecture des blocs (`loadBlockArticle`) pour que toutes les
 * pages Wikipédia de l'application aient le même rendu : texte nettoyé, images,
 * lien d'attribution CC BY-SA. Le retour ramène à l'écran d'origine.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import styles from './Wiki.module.css';
import { loadBlockArticle, type BlockArticle } from '../parcours/blockArticle';

export function WikiPage(): React.ReactElement {
  const { lang = 'fr', title = '' } = useParams<{ lang: string; title: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [article, setArticle] = useState<BlockArticle | null>(null);
  const [failed, setFailed] = useState(false);
  const back = params.get('back');

  useEffect(() => {
    const guard = { cancelled: false };
    void (async () => {
      const loaded = await loadBlockArticle(lang, decodeURIComponent(title));
      if (guard.cancelled) return;
      if (loaded) { setArticle(loaded); setFailed(false); }
      else { setArticle(null); setFailed(true); }
    })();
    return () => { guard.cancelled = true; };
  }, [lang, title]);

  // Le lecteur peint un fond sombre : le canevas doit suivre, sinon le blanc
  // du thème clair apparaît sous le texte au-delà d'un écran.
  useEffect(() => {
    document.body.classList.add('wiki-open');
    return () => { document.body.classList.remove('wiki-open'); };
  }, []);

  const goBack = (): void => {
    if (back) {
      void navigate(back);
      return;
    }
    if (window.history.length > 1) window.history.back();
    else void navigate('/parcours');
  };

  return (
    <div className={styles['page']}>
      <header className={styles['header']}>
        <button type="button" className={styles['back']} onClick={goBack} aria-label="Retour">‹</button>
        <h1 className={styles['title']}>{article?.title ?? decodeURIComponent(title)}</h1>
        {article && (
          <a className={styles['source']} href={article.url} target="_blank" rel="noopener noreferrer">
            Wikipédia
          </a>
        )}
      </header>

      <main className={styles['main']}>
        {failed && <p className={styles['notice']}>Cette page n’est pas disponible hors ligne.</p>}
        {!failed && !article && <p className={styles['notice']}>Chargement…</p>}
        {article && (
          <>
            <article className={styles['article']} dangerouslySetInnerHTML={{ __html: article.html }} />
            <p className={styles['attribution']}>
              Contenu sous licence CC BY-SA 4.0, d’après{' '}
              <a href={article.url} target="_blank" rel="noopener noreferrer">Wikipédia en {lang}</a>.
            </p>
          </>
        )}
      </main>
    </div>
  );
}
