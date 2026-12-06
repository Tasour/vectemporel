/**
 * Affichage plein écran d'une image d'article, dans l'application.
 *
 * Cliquer une vignette de Wikipédia ouvrait jusqu'ici la page dans un autre
 * onglet : on perdait l'article et la position de lecture. L'image s'ouvre
 * maintenant par-dessus, à la plus grande taille que le serveur accepte.
 */
import { useEffect, useMemo, useState } from 'react';
import styles from './ImageLightbox.module.css';

export interface LightboxImage {
  src: string;
  alt: string;
  caption?: string;
}

/** Tailles demandées, de la plus grande à la vignette d'origine. */
const WIDTHS = [1280, 500];

/** Variantes d'une vignette Wikimedia, de la plus grande à l'originale. */
function candidates(src: string): string[] {
  // On retire les paramètres de campagne, puis on ne change QUE la taille dans
  // une URL absolue : renvoyer un chemin relatif pointait vers notre serveur.
  const [base] = src.split('?');
  if (!base) return [src];
  const match = /^(https?:\/\/.+\/thumb\/.+)\/(?:\d+)px-([^/]+)$/u.exec(base);
  const prefix = match?.[1];
  const file = match?.[2];
  if (!prefix || !file) return [base];
  const out = WIDTHS.map((width) => `${prefix}/${String(width)}px-${file}`);
  return [...new Set([...out, base])];
}

export function ImageLightbox({
  image,
  onClose,
}: {
  image: LightboxImage | null;
  onClose: () => void;
}): React.JSX.Element | null {
  const sources = useMemo(() => (image ? candidates(image.src) : []), [image]);
  // La tentative est indexée par image : changer d'image repart de la plus
  // grande taille sans effet ni rendu en cascade.
  const [attempts, setAttempts] = useState<Record<string, number>>({});
  const attempt = image ? (attempts[image.src] ?? 0) : 0;
  const setAttempt = (value: number | ((current: number) => number)): void => {
    if (!image) return;
    setAttempts((all) => {
      const current = all[image.src] ?? 0;
      const next = typeof value === 'function' ? value(current) : value;
      return { ...all, [image.src]: next };
    });
  };

  useEffect(() => {
    if (!image) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [image, onClose]);

  if (!image) return null;
  const src = sources[Math.min(attempt, sources.length - 1)] ?? image.src;

  return (
    <div
      className={styles['backdrop']}
      role="dialog"
      aria-modal="true"
      aria-label={image.alt || 'Image de l’article'}
      onClick={onClose}
    >
      <button type="button" className={styles['close']} onClick={onClose} aria-label="Fermer l’image">
        ×
      </button>
      <figure className={styles['figure']} onClick={(event) => { event.stopPropagation(); }}>
        <img
          src={src}
          alt={image.alt}
          // Toutes les tailles ne sont pas disponibles : on redescend jusqu'à
          // la vignette d'origine, qui existe toujours.
          onError={() => {
            setAttempt((current) => (current < sources.length - 1 ? current + 1 : current));
          }}
        />
        {image.caption && <figcaption>{image.caption}</figcaption>}
      </figure>
    </div>
  );
}
