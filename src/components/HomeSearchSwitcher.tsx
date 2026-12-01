"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Assistant } from "./Assistant";
import { QuickSearch } from "./QuickSearch";

type HomeSearchMode = "assistant" | "dates";

const TABS: { mode: HomeSearchMode; label: string }[] = [
  { mode: "assistant", label: "Assistente" },
  { mode: "dates", label: "Buscar por datas" },
];

/**
 * Alterna diretamente na Home entre perguntar em português ao assistente
 * e preencher o formulário tradicional de busca por datas, sem esconder o formulário.
 */
export function HomeSearchSwitcher() {
  const baseId = useId();
  const [mode, setMode] = useState<HomeSearchMode>("assistant");
  const tabRefs = useRef<Record<HomeSearchMode, HTMLButtonElement | null>>({
    assistant: null,
    dates: null,
  });

  function selectAndFocus(next: HomeSearchMode) {
    setMode(next);
    tabRefs.current[next]?.focus();
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % TABS.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = TABS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    selectAndFocus(TABS[nextIndex].mode);
  }

  return (
    <div className="home-search-switcher">
      <div className="home-search-tabs" role="tablist" aria-label="Como deseja buscar">
        {TABS.map((tab, index) => {
          const active = mode === tab.mode;
          return (
            <button
              key={tab.mode}
              ref={(el) => {
                tabRefs.current[tab.mode] = el;
              }}
              id={`${baseId}-tab-${tab.mode}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`${baseId}-panel-${tab.mode}`}
              tabIndex={active ? 0 : -1}
              className={`home-search-tab${active ? " is-active" : ""}`}
              onClick={() => setMode(tab.mode)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div
        id={`${baseId}-panel-assistant`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-assistant`}
        hidden={mode !== "assistant"}
      >
        <Assistant />
      </div>
      <div
        id={`${baseId}-panel-dates`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-dates`}
        hidden={mode !== "dates"}
      >
        <QuickSearch />
      </div>
    </div>
  );
}
