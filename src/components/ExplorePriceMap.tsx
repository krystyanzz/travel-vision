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
  const occupied: { x: number; y: number }[] = [];
  const pins = [...chart.routes].sort((a,b) => Number(b.g.destination === active) - Number(a.g.destination === active));
  const { width, height } = size;
  const offsetX = width / 2 * (1 - view.zoom) + view.x;
  const offsetY = height / 2 * (1 - view.zoom) + view.y;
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
    </svg>
    {chart.routes.filter((route, index, all) => route.hub && all.findIndex(r => r.g.origin === route.g.origin) === index).map(({g, hub}) =>
      <span key={g.origin} className="xp-origin" style={{left:hub![0]*view.zoom+offsetX,top:hub![1]*view.zoom+offsetY}}>{g.origin}</span>)}
    {pins.map(({ g, point }) => {
      const x = point[0]*view.zoom + offsetX, baseY = point[1]*view.zoom + offsetY;
      if (x < 0 || x > width || baseY < 0 || baseY > height) return null;
      const left = Math.max(64, Math.min(width-64,x));
      const y = [0,-46,46,-92,92].map(n => baseY+n).find(y => y>23 && y<height-23 && occupied.every(p => Math.abs(p.x-left)>132 || Math.abs(p.y-y)>44));
      if (y == null) return null;
      occupied.push({ x:left,y });
      return <button key={g.destination} className="xp-pin" aria-pressed={active===g.destination}
        style={{ left, top:y }} onClick={() => {setPicked(g.destination); onSelect(g.destination);}}>
        {g.destination} · {g.bestAward ? (g.bestAward.pricing.miles! / 1000).toLocaleString("pt-BR")+"k mi" : formatBrl(g.bestCash?.pricing.cashBrl,true)}
      </button>;
    })}
    <div className="xp-controls"><button aria-label="Aproximar" onClick={() => zoom(1.35)}>+</button>
      <button aria-label="Afastar" onClick={() => zoom(1/1.35)}>−</button>
      <button onClick={() => setView(initialView)}>Centralizar</button></div>
    {selected && <div className="xp-preview"><strong>{selected.city}</strong><span>{selected.origin} → {selected.destination}</span>
      <button onClick={() => onOpen(selected)}>Ver detalhes →</button></div>}
  </div>;
}
