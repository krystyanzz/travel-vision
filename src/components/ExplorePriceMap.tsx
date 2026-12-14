"use client";

import { geoEqualEarth, geoPath, geoGraticule10 } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { Position } from "geojson";
import world from "world-atlas/countries-110m.json";
import { useState, useMemo, useRef, useEffect } from "react";
import { airport } from "@/core/airportsDb";
import { formatBrl, type DestinationGroup } from "./exploreHelpers";

const atlas = world as unknown as Topology<{ countries: GeometryCollection }>;
const land = feature(atlas, atlas.objects.countries);
const grid = geoGraticule10();
const initialView = { zoom: 1, x: 0, y: 0 };

export function ExplorePriceMap({ groups, active, onSelect, onOpen }: {
  groups: DestinationGroup[];
  active: string | null;
  onSelect: (code: string) => void;
  onOpen: (group: DestinationGroup) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const [reserved, setReserved] = useState({ top: 72, bottom: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState({ width: 700, height: 560 });
  const [view, setView] = useState(initialView);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (!host.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width, height });
    });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setView(initialView); setPicked(null); }, [groups]);
  const chart = useMemo(() => {
    const { width, height } = size;
    const routes = groups.flatMap(g => {
      if (g.lon == null || g.lat == null) return [];
      const hub = airport(g.origin);
      const dest: [number, number] = [g.lon, g.lat];
      return [{ g, dest, start: hub ? [hub.lon, hub.lat] as [number, number] : null }];
    });
    const coordinates: Position[] = routes.flatMap(r => r.start ? [r.start, r.dest] : [r.dest]);
    const projection = geoEqualEarth().translate([width / 2, height / 2]).scale(width / 6);
    if (coordinates.length > 1 && new Set(coordinates.map(p => p.join(","))).size > 1) {
      projection.fitExtent([[75, 85], [width - 80, height - 100]], { type: "MultiPoint", coordinates });
    } else if (routes.length) projection.center(routes[0].dest);
    const path = geoPath(projection);
    return { land: path(land), grid: path(grid), routes: routes.map(r => ({
      ...r, point: projection(r.dest)!, hub: r.start && projection(r.start),
      arc: r.start && path({ type: "LineString", coordinates: [r.start, r.dest] })
    })) };
  }, [groups, size]);
  const selected = groups.find(g => g.destination === picked);
  useEffect(() => {
    const measure = () => setReserved({
      top: (controls.current?.offsetHeight ?? 52) + 20,
      bottom: preview.current ? preview.current.offsetHeight + 24 : 0,
    });
    const observer = new ResizeObserver(measure);
    if (controls.current) observer.observe(controls.current);
    if (preview.current) observer.observe(preview.current);
    measure();
    return () => observer.disconnect();
  }, [selected]);
  const sortedRoutes = [...chart.routes].sort((a, b) => Number(b.g.destination === active) - Number(a.g.destination === active));
  const { width, height } = size;
  const offsetX = width / 2 * (1 - view.zoom) + view.x;
  const offsetY = height / 2 * (1 - view.zoom) + view.y;
  const CANDIDATE_OFFSETS: readonly [number, number][] = [
    [0, 0],
    [0, -48],
    [0, 48],
    [118, 0],
    [-118, 0],
    [112, -46],
    [-112, -46],
    [112, 46],
    [-112, 46],
    [0, -96],
    [0, 96],
    [136, -86],
    [-136, -86],
  ];
  const occupied: { x: number; y: number }[] = [];
  const placedPins = sortedRoutes.flatMap(({ g, point }) => {
    const anchorX = point[0] * view.zoom + offsetX;
    const anchorY = point[1] * view.zoom + offsetY;
    if (anchorX < -20 || anchorX > width + 20 || anchorY < -20 || anchorY > height + 20) return [];
    for (const [dx, dy] of CANDIDATE_OFFSETS) {
      const cx = Math.max(72, Math.min(width - 72, anchorX + dx));
      const top = reserved.top + 24;
      const bottom = height - reserved.bottom - 24;
      if (bottom < top) continue;
      const cy = Math.max(top, Math.min(bottom, anchorY + dy));
      if (occupied.every((p) => Math.abs(p.x - cx) > 142 || Math.abs(p.y - cy) > 46)) {
        occupied.push({ x: cx, y: cy });
        return [{ g, anchorX, anchorY, left: cx, top: cy, nudged: Math.hypot(cx - anchorX, cy - anchorY) > 22 }];
      }
    }
    return [];
  });
  function zoom(factor: number) {
    setView(v => ({ ...v, zoom: Math.min(8, Math.max(.6, v.zoom * factor)) }));
  }
  return <div className="xp-map" ref={host} aria-label="Mapa de preços por destino">
    <svg width="100%" height="100%" aria-hidden="true" onPointerDown={e => {
      drag.current = { x: e.clientX, y: e.clientY };
      e.currentTarget.setPointerCapture(e.pointerId);
    }} onLostPointerCapture={() => { drag.current = null; }} onPointerMove={e => {
      if (!drag.current) return;
      const dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y;
      drag.current = { x: e.clientX, y: e.clientY };
      setView(v => ({ ...v, x: v.x + dx, y: v.y + dy }));
    }}>
      <g transform={`translate(${offsetX},${offsetY}) scale(${view.zoom})`}>
        <path className="xp-grid" d={chart.grid ?? ""}/>
        <path className="xp-land" d={chart.land ?? ""}/>
        {chart.routes.map(({g, arc, hub, point}) => <g key={g.destination}>
          <path className={g.destination === active ? "xp-arc active" : "xp-arc"} d={arc ?? ""}/>
          {hub && <circle cx={hub[0]} cy={hub[1]} r={4/view.zoom} className="xp-hub"/>}
          <circle cx={point[0]} cy={point[1]} r={3/view.zoom} className="xp-hub"/>
        </g>)}
      </g>
      {placedPins.filter((p) => p.nudged).map((p) => (
        <line
          key={`stem-${p.g.destination}`}
          x1={p.anchorX}
          y1={p.anchorY}
          x2={p.left}
          y2={p.top}
          className="xp-pin-stem"
        />
      ))}
    </svg>
    {chart.routes.filter((route, index, all) => route.hub && all.findIndex(r => r.g.origin === route.g.origin) === index).map(({g, hub}) =>
      <span key={g.origin} className="xp-origin" style={{left:hub![0]*view.zoom+offsetX,top:hub![1]*view.zoom+offsetY}}>{g.origin}</span>)}
    {placedPins.map(({ g, left, top }) => (
      <button key={g.destination} className="xp-pin" aria-pressed={active===g.destination}
        style={{ left, top }} onClick={() => {setPicked(g.destination); onSelect(g.destination);}}>
        {g.destination} · {g.bestAward ? (g.bestAward.pricing.miles! / 1000).toLocaleString("pt-BR")+"k mi" : formatBrl(g.bestCash?.pricing.cashBrl,true)}
      </button>
    ))}
    <div ref={controls} className="xp-controls"><button aria-label="Aproximar" onClick={() => zoom(1.35)}>+</button>
      <button aria-label="Afastar" onClick={() => zoom(1/1.35)}>−</button>
      <button onClick={() => setView(initialView)}>Centralizar</button></div>
    {selected && <div ref={preview} className="xp-preview"><strong>{selected.city}</strong><span>{selected.origin} → {selected.destination}</span>
      <button onClick={() => onOpen(selected)}>Ver detalhes →</button></div>}
  </div>;
}
