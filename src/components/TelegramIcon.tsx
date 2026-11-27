/** Avião de papel do Telegram em SVG puro (renderizável no servidor, sem JS no cliente). */
export function TelegramIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M21.2 4.3 2.9 11.4c-.9.35-.88 1.63.03 1.95l4.6 1.6 1.78 5.5c.25.78 1.24 1.02 1.82.44l2.6-2.58 4.7 3.45c.67.5 1.63.13 1.8-.69l3.1-14.7c.2-.95-.73-1.75-1.63-1.4Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="m7.6 14.9 9.6-6.6-6.9 8.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
