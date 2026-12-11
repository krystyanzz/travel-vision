"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

export function useMedia(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = matchMedia(query);
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

export function Sheet({ id, label, onClose, children, footer, className }: {
  id?: string; label: string; onClose: () => void; children: ReactNode; footer?: ReactNode;
  /** Classe extra (ex.: variante centralizada no desktop); a base `.mobile-sheet` é sempre mantida. */
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    const trigger = document.activeElement;
    dialog.showModal();
    root.style.overflow = "hidden";
    return () => {
      dialog.close();
      root.style.overflow = overflow;
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={ref} id={id} className={className ? "mobile-sheet " + className : "mobile-sheet"} aria-label={label}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.target === event.currentTarget && (event.clientY < rect.top || event.clientX < rect.left || event.clientX > rect.right || event.clientY > rect.bottom)) onClose();
    }}>
    <div className="sheet-heading"><strong>{label}</strong><button type="button" aria-label="Fechar" onClick={onClose}>×</button></div>
    <div className="sheet-content">{children}</div>
    {footer && <footer className="sheet-actions">{footer}</footer>}
  </dialog>;
}

export function useAnchorClamp(panel: RefObject<HTMLDivElement | null>, anchor: RefObject<HTMLElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const el = panel.current;
    const target = anchor.current;
    if (!active || !el || !target) return;
    function position() {
      if (!el || !target) return;
      const rect = target.getBoundingClientRect();
      const header = document.querySelector(".site-header");
      const headerBottom = header ? Math.max(0, Math.ceil(header.getBoundingClientRect().bottom)) : 0;
      const minTop = Math.max(8, headerBottom + 8);
      const maxH = Math.max(180, innerHeight - minTop - 8);
      el.style.maxHeight = `${maxH}px`;
      const panelH = Math.min(el.offsetHeight, maxH);
      const left = Math.min(rect.left, innerWidth - el.offsetWidth - 8);
      const below = rect.bottom + 6;
      const fitsBelow = below + panelH <= innerHeight - 8;
      const above = rect.top - panelH - 6;
      const top = fitsBelow
        ? below
        : above >= minTop
          ? above
          : Math.max(minTop, Math.min(below, innerHeight - panelH - 8));
      const parent = el.offsetParent?.getBoundingClientRect();
      el.style.left = Math.max(8, left) - (parent?.left ?? 0) + "px";
      el.style.top = Math.max(minTop, top) - (parent?.top ?? 0) + "px";
      el.style.right = "auto";
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(el);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [active, panel, anchor]);
}
