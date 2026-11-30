"use client";

import { useState } from "react";
import { Assistant } from "./Assistant";
import { QuickSearch } from "./QuickSearch";

type HomeSearchMode = "assistant" | "dates";

/**
 * Alterna diretamente na Home entre perguntar em português ao assistente
 * e preencher o formulário tradicional de busca por datas, sem esconder o formulário.
 */
export function HomeSearchSwitcher() {
  const [mode, setMode] = useState<HomeSearchMode>("assistant");

  return (
    <div className="home-search-switcher">
      <div className="home-search-tabs" role="tablist" aria-label="Como deseja buscar">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "assistant"}
          className={`home-search-tab${mode === "assistant" ? " is-active" : ""}`}
          onClick={() => setMode("assistant")}
        >
          Perguntar ao assistente
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "dates"}
          className={`home-search-tab${mode === "dates" ? " is-active" : ""}`}
          onClick={() => setMode("dates")}
        >
          Buscar por datas
        </button>
      </div>

      <div hidden={mode !== "assistant"}>
        <Assistant />
      </div>
      <div hidden={mode !== "dates"}>
        <QuickSearch />
      </div>
    </div>
  );
}
