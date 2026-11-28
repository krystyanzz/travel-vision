"use client";

import { useEffect, useState, type ReactNode } from "react";
import { hashOpensSection } from "./exploreState";

/**
 * <details> que só monta o conteúdo (e as consultas dele) quando o cliente abre a seção pela
 * primeira vez. Depois disso o conteúdo fica montado ao fechar, preservando o que ele escolheu.
 * A âncora da URL (#id) também abre a seção, inclusive ao trocar a âncora sem recarregar.
 */
export function LazyDetails({
  id,
  headingId,
  className,
  summaryClassName,
  summary,
  defaultOpen = false,
  children,
}: {
  id: string;
  headingId?: string;
  className?: string;
  summaryClassName?: string;
  summary: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [mounted, setMounted] = useState(defaultOpen);

  useEffect(() => {
    const openFromHash = () => {
      if (!hashOpensSection(window.location.hash, id)) return;
      setOpen(true);
      setMounted(true);
    };
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, [id]);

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
