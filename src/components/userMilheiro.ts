"use client";

import { useCallback, useEffect, useState } from "react";
import { round2 } from "@/core/cpm/engine";

const STORAGE_KEY = "tv:user-milheiro-brl";
const EVENT_NAME = "tv:milheiro-change";

export const MIN_MILHEIRO_BRL = 5;
export const MAX_MILHEIRO_BRL = 250;

export function normalizeMilheiro(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const rounded = round2(value);
  if (rounded < MIN_MILHEIRO_BRL || rounded > MAX_MILHEIRO_BRL) return null;
  return rounded;
}

export function readSavedMilheiro(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return normalizeMilheiro(parsed);
  } catch {
    return null;
  }
}

export function saveUserMilheiro(value: number | null): number | null {
  const normalized = normalizeMilheiro(value);
  if (typeof window === "undefined") return normalized;
  try {
    if (normalized == null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, String(normalized));
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: normalized }));
  } catch {}
  return normalized;
}

/** Mantém o custo do milheiro do viajante sincronizado entre Simulador, Explorar e Gaveta de ofertas. */
export function useSavedMilheiro() {
  const [saved, setSaved] = useState<number | null>(null);

  useEffect(() => {
    setSaved(readSavedMilheiro());
    const sync = () => setSaved(readSavedMilheiro());
    window.addEventListener(EVENT_NAME, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT_NAME, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const update = useCallback((value: number | null) => {
    const next = saveUserMilheiro(value);
    setSaved(next);
    return next;
  }, []);

  return { savedMilheiro: saved, setSavedMilheiro: update };
}
