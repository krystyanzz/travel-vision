import { airport } from "@/core/airportsDb";
import type { ExploreResponse } from "@/core/contracts";
import { airlineName } from "@/core/partners/partners";

type Offer = ExploreResponse["items"][number];

export const MOBILE_HOME_HUBS = [
  { code: "GRU", label: "São Paulo (GRU)" },
  { code: "GIG", label: "Rio de Janeiro (GIG)" },
  { code: "BSB", label: "Brasília (BSB)" },
  { code: "CNF", label: "Belo Horizonte (CNF)" },
  { code: "REC", label: "Recife (REC)" },
  { code: "SSA", label: "Salvador (SSA)" },
  { code: "POA", label: "Porto Alegre (POA)" },
  { code: "VIX", label: "Vitória (VIX)" },
] as const;

export interface MobileRadarDeal {
  id: string;
  origin: string;
  destination: string;
  originCity: string;
  destinationCity: string;
  departDate: string;
  shortDate: string;
  cashBrl: number;
  carrierName: string | null;
  stopsLabel: string | null;
  breakEvenMiles: number | null;
  breakEvenLabel: string | null;
  href: string;
  isSynthetic: boolean;
}

export interface MobileRadarPin {
  deal: MobileRadarDeal;
  x: number;
  y: number;
  labelX: number;
  labelY: number;
  arcPath: string;
}

export interface MobileRadarMapLayout {
  width: number;
  height: number;
  hub: { code: string; city: string; x: number; y: number } | null;
  pins: MobileRadarPin[];
  landPaths: string[];
}

const MONTHS_PT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** Custo médio conservador de referência para estimativa rápida do ponto de equilíbrio (R$/milheiro). */
const REF_CPM_BRL = 25;

function shortPtDate(iso: string): string {
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  if (!m || !d) return iso;
  return `${String(d).padStart(2, "0")} ${MONTHS_PT[m - 1] ?? ""}`;
}

function estimateBreakEvenMiles(cashBrl: number, origin: string, destination: string): number | null {
  if (!(cashBrl > 0)) return null;
  const orig = airport(origin);
  const dest = airport(destination);
  const domestic = orig?.country === "BR" && dest?.country === "BR";
  const estTaxes = domestic ? 55 : 280;
  const net = cashBrl - estTaxes;
  if (net <= 0) return null;
  const raw = (net / REF_CPM_BRL) * 1000;
  return Math.max(1000, Math.round(raw / 1000) * 1000);
}

function formatMilesShort(miles: number): string {
  const k = Math.round(miles / 1000);
  return `até ${k}k milhas`;
}

function regionBucket(code: string): "BR" | "SA" | "NA" | "EU" | "OTHER" {
  const info = airport(code);
  if (!info) return "OTHER";
  if (info.country === "BR") return "BR";
  if (info.lat < 14 && info.lon < -30) return "SA";
  if (info.lat >= 14 && info.lon < -30) return "NA";
  if (info.lon >= -20 && info.lat >= 30) return "EU";
  return "OTHER";
}

/**
 * Seleciona as melhores tarifas reais em dinheiro saindo de `origin` (deduplicadas por destino),
 * priorizando o menor preço geral + diversidade geográfica para o mapa interativo mobile.
 */
export function buildMobileRadarDeals(
  items: readonly Offer[],
  origin: string,
  today: string,
  maxPins = 5,
): MobileRadarDeal[] {
  const upperOrigin = origin.trim().toUpperCase();
  const valid = items.filter(
    (item) =>
      item.kind === "cash" &&
      item.pricing.cashBrl != null &&
      item.pricing.cashBrl > 0 &&
      item.departDate >= today &&
      item.origin !== item.destination,
  );
  const fromOrigin = valid.filter((item) => item.origin === upperOrigin);
  const pool = fromOrigin.length > 0 ? fromOrigin : valid;

  // Menor preço por destino
  const bestByDest = new Map<string, Offer>();
  for (const item of pool) {
    const prev = bestByDest.get(item.destination);
    if (!prev || (item.pricing.cashBrl ?? Infinity) < (prev.pricing.cashBrl ?? Infinity)) {
      bestByDest.set(item.destination, item);
    }
  }

  const sorted = [...bestByDest.values()].sort(
    (a, b) => (a.pricing.cashBrl ?? Infinity) - (b.pricing.cashBrl ?? Infinity),
  );

  // Garante o menor preço absoluto + 1 representante por região (Brasil, América do Sul, Europa, EUA) antes de preencher
  const chosen: Offer[] = [];
  const chosenDests = new Set<string>();
  const seenRegions = new Set<string>();

  if (sorted[0]) {
    chosen.push(sorted[0]);
    chosenDests.add(sorted[0].destination);
    seenRegions.add(regionBucket(sorted[0].destination));
  }
  for (const item of sorted) {
    if (chosen.length >= maxPins) break;
    const bucket = regionBucket(item.destination);
    if (!chosenDests.has(item.destination) && !seenRegions.has(bucket)) {
      chosen.push(item);
      chosenDests.add(item.destination);
      seenRegions.add(bucket);
    }
  }
  for (const item of sorted) {
    if (chosen.length >= maxPins) break;
    if (!chosenDests.has(item.destination)) {
      chosen.push(item);
      chosenDests.add(item.destination);
    }
  }

  return chosen.map((item) => {
    const cashBrl = Math.round(item.pricing.cashBrl!);
    const origInfo = airport(item.origin);
    const destInfo = airport(item.destination);
    const carrier = item.operatingCarriers[0] ? airlineName(item.operatingCarriers[0]) : null;
    const stopsLabel =
      item.stops === 0 ? "Direto" : item.stops != null ? `${item.stops} escala${item.stops > 1 ? "s" : ""}` : null;
    const breakEvenMiles = estimateBreakEvenMiles(cashBrl, item.origin, item.destination);

    return {
      id: `${item.origin}-${item.destination}-${item.departDate}`,
      origin: item.origin,
      destination: item.destination,
      originCity: origInfo?.city ?? item.origin,
      destinationCity: destInfo?.city ?? item.destination,
      departDate: item.departDate,
      shortDate: shortPtDate(item.departDate),
      cashBrl,
      carrierName: carrier,
      stopsLabel,
      breakEvenMiles,
      breakEvenLabel: breakEvenMiles ? formatMilesShort(breakEvenMiles) : null,
      href: `/busca?de=${encodeURIComponent(item.origin)}&para=${encodeURIComponent(item.destination)}&ida=${encodeURIComponent(item.departDate)}`,
      isSynthetic: item.isSynthetic,
    };
  });
}

// Janela geográfica fixa cobrindo Américas + Atlântico + Europa Ocidental (corredores reais do viajante BR)
const LON_MIN = -104;
const LON_MAX = 22;
const LAT_MIN = -44;
const LAT_MAX = 58;

function projectCoord(lon: number, lat: number, width: number, height: number): [number, number] {
  const x = ((Math.max(LON_MIN, Math.min(LON_MAX, lon)) - LON_MIN) / (LON_MAX - LON_MIN)) * width;
  const y = ((LAT_MAX - Math.max(LAT_MIN, Math.min(LAT_MAX, lat))) / (LAT_MAX - LAT_MIN)) * height;
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
}

// Polígonos geográficos leves (lon, lat) projetados no mesmo sistema de coordenadas dos aeroportos
const CONTINENT_POLYGONS: readonly (readonly [number, number][])[] = [
  // América do Sul
  [
    [-80, 9], [-72, 11], [-62, 10], [-51, 2], [-35, -6], [-35, -10], [-40, -21],
    [-48, -26], [-54, -34], [-63, -41], [-68, -44], [-73, -44], [-73, -33],
    [-71, -18], [-81, -5], [-79, 2],
  ],
  // América do Norte + Caribe (recorte relevante EUA/México)
  [
    [-104, 52], [-82, 54], [-62, 46], [-70, 41], [-75, 35], [-80, 25],
    [-82, 29], [-90, 29], [-97, 26], [-97, 19], [-88, 21], [-84, 10], [-95, 16], [-104, 20],
  ],
  // Europa Ocidental
  [
    [-10, 37], [-9, 43], [-2, 43], [-5, 48], [2, 51], [8, 54], [18, 55],
    [22, 45], [16, 40], [12, 42], [4, 43], [-5, 36],
  ],
  // Ilhas Britânicas
  [[-6, 50], [-5, 57], [1, 57], [2, 51]],
  // África Ocidental / Norte
  [
    [-17, 15], [-13, 28], [-6, 35], [10, 37], [22, 32], [22, -5],
    [10, -5], [9, 4], [-8, 5], [-17, 15],
  ],
];

function buildLandPaths(width: number, height: number): string[] {
  return CONTINENT_POLYGONS.map((poly) => {
    const pts = poly.map(([lon, lat]) => projectCoord(lon, lat, width, height));
    return `M ${pts.map(([x, y]) => `${x} ${y}`).join(" L ")} Z`;
  });
}

const PIN_OFFSETS: readonly [number, number][] = [
  [0, 0],
  [0, -32],
  [0, 32],
  [54, -22],
  [-54, -22],
  [54, 22],
  [-54, 22],
  [0, -64],
  [0, 64],
  [92, 0],
  [-92, 0],
];

/**
 * Projeta o aeroporto de origem e os destinos reais num mapa SVG leve (zero dependências extras)
 * com arcos curvos e anti-colisão para etiquetas de preço.
 */
export function projectRadarMap(
  originCode: string,
  deals: readonly MobileRadarDeal[],
  width = 340,
  height = 270,
): MobileRadarMapLayout {
  const hubInfo = airport(originCode) ?? airport(deals[0]?.origin ?? "GRU");
  const hubCoords = hubInfo ? projectCoord(hubInfo.lon, hubInfo.lat, width, height) : null;
  const hub =
    hubInfo && hubCoords
      ? { code: hubInfo.iata, city: hubInfo.city, x: hubCoords[0], y: hubCoords[1] }
      : null;

  const occupied: { x: number; y: number }[] = [];
  if (hub) {
    // Reserva área ao redor do ponto e do selo da origem para nenhuma etiqueta cobrir o hub
    occupied.push({ x: hub.x, y: hub.y });
    occupied.push({ x: hub.x, y: Math.min(height - 20, hub.y + 22) });
  }

  const padX = 52;
  const padTop = 24;
  const padBottom = 38;
  const pins: MobileRadarPin[] = [];

  for (const deal of deals) {
    const destInfo = airport(deal.destination);
    if (!destInfo) continue;
    const [x, y] = projectCoord(destInfo.lon, destInfo.lat, width, height);

    const startX = hub?.x ?? width * 0.45;
    const startY = hub?.y ?? height * 0.78;
    const midX = (startX + x) / 2;
    const midY = (startY + y) / 2;
    const dist = Math.hypot(x - startX, y - startY);
    const lift = Math.min(54, Math.max(16, dist * 0.28));
    const ctrlX = Math.round(midX * 10) / 10;
    const ctrlY = Math.round(Math.max(8, midY - lift) * 10) / 10;
    const arcPath = `M ${startX} ${startY} Q ${ctrlX} ${ctrlY} ${x} ${y}`;

    let labelX = Math.max(padX, Math.min(width - padX, x));
    let labelY = Math.max(padTop, Math.min(height - padBottom, y));
    for (const [dx, dy] of PIN_OFFSETS) {
      const cx = Math.max(padX, Math.min(width - padX, x + dx));
      const cy = Math.max(padTop, Math.min(height - padBottom, y + dy));
      const clear = occupied.every((p) => Math.abs(p.x - cx) >= 92 || Math.abs(p.y - cy) >= 34);
      if (clear) {
        labelX = cx;
        labelY = cy;
        break;
      }
    }
    occupied.push({ x: labelX, y: labelY });

    pins.push({
      deal,
      x,
      y,
      labelX: Math.round(labelX * 10) / 10,
      labelY: Math.round(labelY * 10) / 10,
      arcPath,
    });
  }

  return {
    width,
    height,
    hub,
    pins,
    landPaths: buildLandPaths(width, height),
  };
}
