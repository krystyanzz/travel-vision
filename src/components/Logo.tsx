// Marca Travel Vision: precisão de aviação em traço limpo (adaptável a Light e Dark mode).
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="28" height="28" rx="7" fill="var(--text)" />
      <path
        d="M8.5 19.5C12 13 18.5 10.5 23.5 11.5"
        stroke="var(--bg)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M21 9.5 24 11.6 21.3 13.7"
        stroke="var(--bg)"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="11.5" cy="19.5" r="2.2" fill="var(--accent)" />
    </svg>
  );
}
