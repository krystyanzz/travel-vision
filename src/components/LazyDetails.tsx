"use client";

import { useEffect, useState, type ReactNode } from "react";
import { hashOpensSection, routeMapOriginParam } from "./exploreState";

/**
 * <details> que só monta o conteúdo (e as consultas dele) quando o cliente abre a seção pela
 * primeira vez. Depois disso o conteúdo fica montado ao fechar, preservando o que ele escolheu.
 * A âncora da URL (#id) ou o query param opcional (ex.: ?de=GRU) também abrem a seção.
 */
export function LazyDetails({
  id,
  headingId,
  className,
  summaryClassName,
  summary,
  defaultOpen = false,
  openOnOriginQueryParam = false,
  children,
}: {
  id: string;
  headingId?: string;
  className?: string;
  summaryClassName?: string;
  summary: ReactNode;
  defaultOpen?: boolean;
  openOnOriginQueryParam?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [mounted, setMounted] = useState(defaultOpen);

  useEffect(() => {
    const syncFromLocation = () => {
      const hashMatch = hashOpensSection(window.location.hash, id);
      const queryMatch =
        openOnOriginQueryParam &&
        routeMapOriginParam(new URLSearchParams(window.location.search).get("de") ?? "") !== null;
      if (!hashMatch && !queryMatch) return;
      setOpen(true);
      setMounted(true);
    };
    syncFromLocation();
    window.addEventListener("hashchange", syncFromLocation);
    return () => window.removeEventListener("hashchange", syncFromLocation);
  }, [id, openOnOriginQueryParam]);

  return (
    <details
      id={id}
      className={className}
      aria-labelledby={headingId}
      open={open}
      onToggle={(event) => {
        const isOpen = event.currentTarget.open;
        setOpen(isOpen);
        if (isOpen) setMounted(true);
      }}
    >
      <summary className={summaryClassName}>{summary}</summary>
      {mounted ? children : null}
    </details>
  );
}
