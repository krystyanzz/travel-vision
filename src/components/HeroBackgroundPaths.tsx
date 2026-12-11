/**
 * Backdrop futurista contido (estilo Background Paths da Kokonut UI):
 * arcos leves de rotas aéreas em SVG puro (zero WebGL, zero JS no cliente),
 * baixa opacidade com máscara radial suave nas bordas e oculto no mobile (<= 768px).
 */
const FLIGHT_ARCS = [
  { d: "M -80 420 Q 340 120 760 220 T 1540 80", width: 1.25, opacity: 0.75 },
  { d: "M -60 480 Q 420 180 860 260 T 1560 150", width: 1.0, opacity: 0.55 },
  { d: "M -40 340 Q 280 90 680 180 T 1500 260", width: 0.9, opacity: 0.45 },
  { d: "M 80 540 Q 520 240 940 190 T 1560 320", width: 1.15, opacity: 0.65 },
  { d: "M -100 250 Q 380 40 820 150 T 1520 390", width: 0.85, opacity: 0.35 },
  { d: "M 180 560 Q 620 290 1080 120 T 1580 60", width: 1.1, opacity: 0.5 },
  { d: "M -90 170 Q 440 280 920 110 T 1540 210", width: 0.8, opacity: 0.32 },
] as const;

const ROUTE_NODES = [
  { cx: 295, cy: 205 },
  { cx: 745, cy: 218 },
  { cx: 1120, cy: 138 },
  { cx: 540, cy: 256 },
  { cx: 940, cy: 190 },
] as const;

export function HeroBackgroundPaths() {
  return (
    <div className="pd-hero-bg-clip" aria-hidden="true">
      <div className="pd-hero-radial" />
      <div className="pd-hero-paths">
        <svg
          viewBox="0 0 1440 520"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="pd-arc-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.05" />
              <stop offset="35%" stopColor="#38bdf8" stopOpacity="0.85" />
              <stop offset="72%" stopColor="#34d399" stopOpacity="0.7" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.05" />
            </linearGradient>
            <pattern id="pd-grid-pattern" width="64" height="64" patternUnits="userSpaceOnUse">
              <path
                d="M 64 0 L 0 0 0 64"
                stroke="currentColor"
                strokeOpacity="0.16"
                strokeWidth="0.75"
              />
            </pattern>
          </defs>

          <rect width="1440" height="520" fill="url(#pd-grid-pattern)" />

          {FLIGHT_ARCS.map((arc, idx) => (
            <path
              key={idx}
              d={arc.d}
              stroke="url(#pd-arc-grad)"
              strokeWidth={arc.width}
              strokeOpacity={arc.opacity}
              strokeLinecap="round"
            />
          ))}

          {ROUTE_NODES.map((node, idx) => (
            <g key={idx}>
              <circle cx={node.cx} cy={node.cy} r="5.5" fill="#38bdf8" fillOpacity="0.16" />
              <circle cx={node.cx} cy={node.cy} r="2.2" fill="#38bdf8" fillOpacity="0.85" />
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}
