import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import styles from './Parcours.module.css';

interface ParcoursEntry {
  slug: string;
  title: string;
  subtitle: string;
  modules: number;
  blocks: number;
  playable: number;
  minutes: number;
}

interface Index {
  count: number;
  parcours: ParcoursEntry[];
}

function formatHours(minutes: number): string {
  if (!minutes) return '';
  const hours = Math.round(minutes / 60);
  return hours < 1 ? `${String(minutes)} min` : `${String(hours)} h`;
}

/**
 * Accueil des cours : la liste des pays disponibles.
 *
 * Elle ne code aucun parcours en dur : le manifeste publié fait foi, donc un
 * pays ajouté au contenu apparaît ici sans toucher au code.
 */
export function ParcoursIndexPage(): React.ReactElement {
  const navigate = useNavigate();
  const [index, setIndex] = useState<Index | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const guard = { cancelled: false };
    void (async () => {
      try {
        const response = await fetch(new URL('parcours/index.json', document.baseURI).toString());
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as Index;
        if (!guard.cancelled) setIndex(data);
      } catch {
        if (!guard.cancelled) setError('Les parcours sont momentanément indisponibles.');
      }
    })();
    return () => { guard.cancelled = true; };
  }, []);

  return (
    <div className={styles['page']}>
      <header className={styles['header']}>
        <button
          type="button"
          className={styles['back']}
          onClick={() => { void navigate('/'); }}
          aria-label="Retour"
        >
          ‹
        </button>
        <h1 className={styles['title']}>Cours</h1>
      </header>

      <div className={styles['body']}>
        <p className={styles['subtitle']}>
          Chaque parcours suit un pays, période par période. On lit un article,
          puis un quizz vérifie ce qu’on en a retenu.
        </p>

        {error && <p className={styles['notice']} role="status">{error}</p>}
        {!index && !error && <p className={styles['notice']}>Chargement…</p>}

        {index && (
          <ul className={styles['shopList']} aria-label="Parcours disponibles">
            {index.parcours.map((entry) => (
              <li key={entry.slug}>
                <button
                  type="button"
                  className={styles['moduleCard']}
                  onClick={() => { void navigate(`/parcours/${entry.slug}`); }}
                >
                  <span className={styles['moduleHead']}>
                    <span className={styles['moduleName']}>{entry.title}</span>
                    <span className={styles['moduleDates']}>{formatHours(entry.minutes)}</span>
                  </span>
                  <span className={styles['subtitle']}>{entry.subtitle}</span>
                  <span className={styles['meta']}>
                    {entry.modules} modules · {entry.blocks} blocs · {entry.playable} quizz
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
