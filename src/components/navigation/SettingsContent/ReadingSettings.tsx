/**
 * Réglages de lecture des articles.
 *
 * Les cinq leviers de « Modern for Wikipedia » : taille, interligne, police,
 * largeur de colonne, justification. Ils s'appliquent immédiatement aux deux
 * lecteurs (cours et fiche de lieu) par des variables posées sur <html>.
 */
import { useUIStore } from '@/stores/uiStore';
import styles from './ReadingSettings.module.css';

const SIZES = [15, 16, 17, 18, 20] as const;
const LINE_HEIGHTS = [1.5, 1.75, 2] as const;

export function ReadingSettings(): React.JSX.Element {
  const proseSize = useUIStore((state) => state.proseSize);
  const proseLineHeight = useUIStore((state) => state.proseLineHeight);
  const proseFont = useUIStore((state) => state.proseFont);
  const proseWidth = useUIStore((state) => state.proseWidth);
  const proseJustify = useUIStore((state) => state.proseJustify);
  const setProse = useUIStore((state) => state.setProse);

  return (
    <section className={styles['section']} aria-label="Réglages de lecture">
      <h3 className={styles['title']}>Lecture des articles</h3>
      <p className={styles['hint']}>
        S’applique aux articles du cours et des fiches de lieu.
      </p>

      <div className={styles['row']}>
        <span className={styles['label']}>Taille du texte</span>
        <div className={styles['choices']} role="radiogroup" aria-label="Taille du texte">
          {SIZES.map((size) => (
            <button
              key={size}
              type="button"
              role="radio"
              aria-checked={proseSize === size}
              className={proseSize === size ? styles['choiceActive'] : styles['choice']}
              onClick={() => { setProse({ proseSize: size }); }}
            >
              {size}
            </button>
          ))}
        </div>
      </div>

      <div className={styles['row']}>
        <span className={styles['label']}>Interligne</span>
        <div className={styles['choices']} role="radiogroup" aria-label="Interligne">
          {LINE_HEIGHTS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={proseLineHeight === value}
              className={proseLineHeight === value ? styles['choiceActive'] : styles['choice']}
              onClick={() => { setProse({ proseLineHeight: value }); }}
            >
              {value === 1.5 ? 'serré' : value === 1.75 ? 'normal' : 'aéré'}
            </button>
          ))}
        </div>
      </div>

      <div className={styles['row']}>
        <span className={styles['label']}>Police</span>
        <div className={styles['choices']} role="radiogroup" aria-label="Police">
          <button
            type="button"
            role="radio"
            aria-checked={proseFont === 'sans'}
            className={proseFont === 'sans' ? styles['choiceActive'] : styles['choice']}
            onClick={() => { setProse({ proseFont: 'sans' }); }}
          >
            Sans
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={proseFont === 'serif'}
            className={proseFont === 'serif' ? styles['choiceActive'] : styles['choice']}
            onClick={() => { setProse({ proseFont: 'serif' }); }}
          >
            Serif
          </button>
        </div>
      </div>

      <div className={styles['row']}>
        <span className={styles['label']}>Largeur</span>
        <div className={styles['choices']} role="radiogroup" aria-label="Largeur de colonne">
          <button
            type="button"
            role="radio"
            aria-checked={proseWidth === 'full'}
            className={proseWidth === 'full' ? styles['choiceActive'] : styles['choice']}
            onClick={() => { setProse({ proseWidth: 'full' }); }}
          >
            Pleine
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={proseWidth === 'comfort'}
            className={proseWidth === 'comfort' ? styles['choiceActive'] : styles['choice']}
            onClick={() => { setProse({ proseWidth: 'comfort' }); }}
          >
            Confort
          </button>
        </div>
      </div>

      <div className={styles['row']}>
        <span className={styles['label']}>Justifier le texte</span>
        <button
          type="button"
          role="switch"
          aria-checked={proseJustify}
          className={proseJustify ? styles['toggleOn'] : styles['toggle']}
          onClick={() => { setProse({ proseJustify: !proseJustify }); }}
        >
          {proseJustify ? 'oui' : 'non'}
        </button>
      </div>
    </section>
  );
}
