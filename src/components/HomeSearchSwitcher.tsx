"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Assistant } from "./Assistant";
import { QuickSearch } from "./QuickSearch";
import { Sheet } from "./ui/Sheet";

type HomeSearchMode = "assistant" | "dates";

const DESKTOP_TABS: { mode: HomeSearchMode; label: string }[] = [
  { mode: "dates", label: "Buscar voos por datas" },
  { mode: "assistant", label: "Pedir em português" },
];

const MOBILE_TABS: { mode: HomeSearchMode; label: string }[] = [
  { mode: "dates", label: "Voos" },
  { mode: "assistant", label: "Pedir em português" },
];

/**
 * No desktop (> 768px): alterna inline entre Busca por datas (search-first) e Assistente.
 * No mobile (<= 768px): exibe pílula compacta estilo Airbnb ("Para onde vamos?") que abre
 * uma folha limpa em tela cheia com as abas "Voos" e "Pedir em português".
 */
export function HomeSearchSwitcher() {
  const baseId = useId();
  const [mode, setMode] = useState<HomeSearchMode>("dates");
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileMode, setMobileMode] = useState<HomeSearchMode>("dates");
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
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % DESKTOP_TABS.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + DESKTOP_TABS.length) % DESKTOP_TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = DESKTOP_TABS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    selectAndFocus(DESKTOP_TABS[nextIndex].mode);
  }

  function openMobileSearch(initialMode: HomeSearchMode = "dates") {
    setMobileMode(initialMode);
    setMobileSheetOpen(true);
  }

  return (
    <>
      {/* Pílula compacta exclusiva do mobile (<= 768px) */}
      <div className="m-home-search-launcher">
        <button
          type="button"
          className="m-home-search-pill"
          onClick={() => openMobileSearch("dates")}
          aria-haspopup="dialog"
          aria-expanded={mobileSheetOpen}
          data-testid="mobile-home-search-pill"
        >
          <span className="m-home-search-pill-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <circle cx="11" cy="11" r="6.75" stroke="currentColor" strokeWidth="2.1" />
              <path d="M16.25 16.25L20.5 20.5" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
            </svg>
          </span>
          <span className="m-home-search-pill-copy">
            <strong>Para onde vamos?</strong>
            <span>Voos, datas ou peça em português</span>
          </span>
        </button>
      </div>

      {/* Inline preservado 100% no desktop (> 768px) */}
      <div className="home-search-switcher home-search-switcher-inline">
        <div className="home-search-tabs" role="tablist" aria-label="Como deseja buscar">
          {DESKTOP_TABS.map((tab, index) => {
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

      {/* Folha limpa em tela cheia no mobile ao tocar na pílula */}
      {mobileSheetOpen ? (
        <Sheet
          id="mobile-home-search"
          label="Buscar viagem"
          onClose={() => setMobileSheetOpen(false)}
          className="m-search-sheet"
        >
          <div className="m-search-sheet-body">
            <div className="m-seg-tabs" role="tablist" aria-label="Modo de busca">
              {MOBILE_TABS.map((tab) => {
                const active = mobileMode === tab.mode;
                return (
                  <button
                    key={tab.mode}
                    id={`${baseId}-mtab-${tab.mode}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls={`${baseId}-mpanel-${tab.mode}`}
                    className={`m-seg-tab${active ? " is-active" : ""}`}
                    onClick={() => setMobileMode(tab.mode)}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div
              id={`${baseId}-mpanel-dates`}
              role="tabpanel"
              aria-labelledby={`${baseId}-mtab-dates`}
              hidden={mobileMode !== "dates"}
            >
              <QuickSearch />
            </div>

            <div
              id={`${baseId}-mpanel-assistant`}
              role="tabpanel"
              aria-labelledby={`${baseId}-mtab-assistant`}
              hidden={mobileMode !== "assistant"}
            >
              <Assistant />
            </div>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
