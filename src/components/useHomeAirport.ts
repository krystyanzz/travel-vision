"use client";

import { useEffect, useRef } from "react";
import {
  findNearestAirport,
  normalizeOriginCode,
  readRememberedOrigin,
  writeRememberedOrigin,
  type LocateOutcome,
} from "./originHelpers";

// Origem inicial: só a última origem que o cliente escolheu ou buscou neste navegador
// (localStorage "tv:origem"). Abrir a página NUNCA pede a localização: ela só é pedida
// quando o cliente clica em "Usar minha localização" (locateHomeAirport).
// LGPD: as coordenadas são arredondadas (~10 km) antes de sair do navegador, usadas só
// para achar o aeroporto e não são guardadas; aqui fica só o código do aeroporto.

/** Evento desta aba: outro campo da mesma página escolheu uma origem. */
const ORIGIN_EVENT = "tv:origin-change";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Guarda a origem e avisa os outros campos desta página que ainda estão sem origem. */
export function rememberOrigin(code: string) {
  if (!writeRememberedOrigin(storage(), code)) return;
  try {
    window.dispatchEvent(new CustomEvent(ORIGIN_EVENT, { detail: normalizeOriginCode(code) }));
  } catch {}
}

/**
 * Entrega a última origem lembrada e as próximas escolhas desta página. Só lê o
 * localStorage e ouve o evento da aba: nunca pede a localização. Devolve o "desligar".
 */
export function subscribeRememberedOrigin(onFound: (code: string) => void): () => void {
  const last = readRememberedOrigin(storage());
  if (last) onFound(last);
  const onRemembered = (event: Event) => {
    const code = normalizeOriginCode(event instanceof CustomEvent ? event.detail : null);
    if (code) onFound(code);
  };
  window.addEventListener(ORIGIN_EVENT, onRemembered);
  return () => window.removeEventListener(ORIGIN_EVENT, onRemembered);
}

export function useHomeAirport(enabled: boolean, onFound: (code: string) => void) {
  const latest = useRef(onFound);
  useEffect(() => {
    latest.current = onFound;
  });
  useEffect(() => {
    if (!enabled) return;
    return subscribeRememberedOrigin((code) => latest.current(code));
  }, [enabled]);
}

/**
 * O navegador oferece localização nesta página: API presente, página segura (em HTTP,
 * como no celular pela rede local, o navegador sempre nega) e não bloqueada por política.
 */
export function canUseGeolocation(): boolean {
  try {
    if (window.isSecureContext === false) return false;
    if (!("geolocation" in navigator)) return false;
    const { featurePolicy } = document as Document & {
      featurePolicy?: { allowsFeature: (feature: string) => boolean };
    };
    return featurePolicy?.allowsFeature("geolocation") !== false;
  } catch {
    return false;
  }
}

/** Pede a localização (só chame a partir de um clique) e devolve o aeroporto mais perto. */
export function locateHomeAirport(): Promise<LocateOutcome> {
  if (!canUseGeolocation()) return Promise.resolve({ status: "unsupported" });
  return findNearestAirport({
    getPosition: () =>
      new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition((pos) => resolve(pos.coords), reject, {
          enableHighAccuracy: false,
          timeout: 10_000,
          maximumAge: 24 * 3_600_000,
        }),
      ),
    fetchJson: async (path) => {
      const res = await fetch(path, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as unknown;
    },
    // o tempo do navegador não conta enquanto o pedido de permissão está aberto
    giveUp: () => new Promise((resolve) => setTimeout(resolve, 30_000)),
  });
}
