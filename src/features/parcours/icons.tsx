/** Petites icônes du parcours : cadenas, écu, validation. */

interface IconProps {
  size?: number;
  className?: string | undefined;
}

const base = (size: number): React.CSSProperties => ({
  width: size,
  height: size,
  display: 'block',
  flex: '0 0 auto',
});

/** Cadenas fermé : verrou pédagogique (pas une question d'argent). */
export function LockIcon({ size = 14, className }: IconProps): React.ReactElement {
  return (
    <svg viewBox="0 0 24 24" style={base(size)} className={className} aria-hidden="true" fill="currentColor">
      <path d="M12 2a5 5 0 0 0-5 5v2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm0 2a3 3 0 0 1 3 3v2H9V7a3 3 0 0 1 3-3zm0 10a2 2 0 0 1 1 3.73V19h-2v-1.27A2 2 0 0 1 12 14z" />
    </svg>
  );
}

/** Cadenas ouvert : le bloc s'ouvre en payant. */
export function UnlockIcon({ size = 14, className }: IconProps): React.ReactElement {
  return (
    <svg viewBox="0 0 24 24" style={base(size)} className={className} aria-hidden="true" fill="currentColor">
      <path d="M12 2a5 5 0 0 0-5 5h2a3 3 0 0 1 6 0v2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm0 12a2 2 0 0 1 1 3.73V19h-2v-1.27A2 2 0 0 1 12 14z" />
    </svg>
  );
}

/** Écu : la monnaie du parcours. */
export function CoinIcon({ size = 14, className }: IconProps): React.ReactElement {
  return (
    <svg viewBox="0 0 24 24" style={base(size)} className={className} aria-hidden="true" fill="currentColor">
      <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm.9 2.5h-1.8v1.2c-1.5.2-2.6 1.2-2.6 2.6 0 1.6 1.3 2.2 3 2.6 1.3.3 1.8.5 1.8 1.1 0 .5-.5.9-1.3.9-.9 0-1.5-.4-1.6-1.1H9c.1 1.4 1.1 2.3 2.7 2.5v1.2h1.8v-1.2c1.6-.2 2.6-1.1 2.6-2.5 0-1.7-1.4-2.3-3.1-2.7-1.2-.3-1.7-.5-1.7-1 0-.5.4-.9 1.2-.9.8 0 1.3.4 1.4 1h1.7c-.1-1.3-1-2.2-2.6-2.4z" />
    </svg>
  );
}

/** Validé. */
export function CheckIcon({ size = 14, className }: IconProps): React.ReactElement {
  return (
    <svg viewBox="0 0 24 24" style={base(size)} className={className} aria-hidden="true" fill="currentColor">
      <path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" />
    </svg>
  );
}
