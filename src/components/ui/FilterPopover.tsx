"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

interface FilterPopoverProps {
  label: string;
  activeCount?: number;
  activeSummary?: string | null;
  align?: "start" | "end";
  testId?: string;
  children: (close: () => void) => ReactNode;
}

export function FilterPopover({
  label,
  activeCount = 0,
  activeSummary = null,
  align = "start",
  testId,
  children,
}: FilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const hasValue = activeCount > 0 || Boolean(activeSummary);

  return (
    <div className="ui-popover" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`ui-popover-trigger${open ? " is-open" : ""}${hasValue ? " has-value" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        data-testid={testId}
      >
        <span>{activeSummary ? `${label}: ${activeSummary}` : label}</span>
        {activeCount > 0 ? <span className="ui-popover-count">{activeCount}</span> : null}
        <svg className="ui-popover-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M4 6l4 4 4-4"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label={label}
          className={`ui-popover-panel${align === "end" ? " align-end" : ""}`}
        >
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  );
}
