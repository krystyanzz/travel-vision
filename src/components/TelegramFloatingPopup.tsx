"use client";

import { Suspense, useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { TelegramConnectSheet } from "./TelegramConnect";
import { TelegramIcon } from "./TelegramIcon";

const MINIMIZED_KEY = "tv:tg-popup-v2-minimized";

function TelegramFloatingPopupInner() {
  const path = usePathname();
  const searchParams = useSearchParams();
  const isHome = path === "/";
  const exploreSheetActive = path === "/explorar" && searchParams.get("telegram") === "1";

  const [sheetOpen, setSheetOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(MINIMIZED_KEY);
      if (saved === "1") {
        setMinimized(true);
      } else if (window.matchMedia("(max-width: 767px)").matches) {
        // No celular começa compacto como pílula flutuante para nunca cobrir busca ou formulários.
        setMinimized(true);
      }
    } catch {}
    setHydrated(true);
  }, []);

  function minimize() {
    setMinimized(true);
    try {
      sessionStorage.setItem(MINIMIZED_KEY, "1");
    } catch {}
  }

  function openSheet() {
    setSheetOpen(true);
  }

  if (!hydrated || exploreSheetActive) return null;

  return (
    <>
      {!sheetOpen && (
        <aside
          className={`tg-float${isHome ? " is-home" : ""}${minimized ? " is-minimized" : ""}`}
          aria-label="Alertas no Telegram"
          data-testid="telegram-floating-popup"
        >
          {minimized ? (
            <button
              type="button"
              className="tg-float-fab"
              onClick={openSheet}
              aria-haspopup="dialog"
              aria-label="Abrir alertas no Telegram"
              data-testid="telegram-fab-btn"
            >
              <span className="tg-float-fab-icon" aria-hidden="true">
                <TelegramIcon size={18} />
                <span className="tg-float-dot" />
              </span>
              <span className="tg-float-fab-text">Alertas no Telegram</span>
              <span className="tg-float-fab-short" aria-hidden="true">
                Telegram
              </span>
            </button>
          ) : isHome ? (
            <div className="tg-float-card">
              <div className="tg-float-card-head">
                <div className="tg-float-brand">
                  <span className="tg-float-badge-icon" aria-hidden="true">
                    <TelegramIcon size={18} />
                  </span>
                  <div className="tg-float-titles">
                    <span className="tg-float-live">
                      <span className="tg-float-dot" aria-hidden="true" />
                      Bot ao vivo · grátis
                    </span>
                    <strong>Alertas no Telegram</strong>
                  </div>
                </div>
                <button
                  type="button"
                  className="tg-float-close"
                  onClick={minimize}
                  aria-label="Minimizar pop-up do Telegram"
                >
                  ×
                </button>
              </div>
              <p className="tg-float-copy">
                Peça a viagem do seu jeito e receba aviso na hora quando abrir Executiva ou cair o preço.
              </p>
              <div className="tg-float-sample mono" aria-hidden="true">
                GRU → MAD · Executiva · Ref. 42,5k Avios
              </div>
              <div className="tg-float-actions">
                <button
                  type="button"
                  className="btn btn-primary tg-float-cta"
                  onClick={openSheet}
                  aria-haspopup="dialog"
                  data-testid="telegram-popup-cta"
                >
                  <TelegramIcon size={15} />
                  Ativar alertas no Telegram →
                </button>
              </div>
            </div>
          ) : (
            <div className="tg-float-bar">
              <button
                type="button"
                className="tg-float-bar-main"
                onClick={openSheet}
                aria-haspopup="dialog"
                data-testid="telegram-popup-cta"
              >
                <span className="tg-float-badge-icon is-sm" aria-hidden="true">
                  <TelegramIcon size={16} />
                  <span className="tg-float-dot" />
                </span>
                <span className="tg-float-bar-text">
                  <strong>Alertas no Telegram</strong>
                  <small>Avise sua rota e receba na hora</small>
                </span>
                <span className="tg-float-bar-pill" aria-hidden="true">
                  Conectar →
                </span>
              </button>
              <button
                type="button"
                className="tg-float-close"
                onClick={minimize}
                aria-label="Minimizar aviso do Telegram"
              >
                ×
              </button>
            </div>
          )}
        </aside>
      )}

      {sheetOpen ? <TelegramConnectSheet onClose={() => setSheetOpen(false)} /> : null}
    </>
  );
}

/** Pop-up / FAB flutuante do bot do Telegram presente em todas as páginas, com destaque extra na Home. */
export function TelegramFloatingPopup() {
  return (
    <Suspense fallback={null}>
      <TelegramFloatingPopupInner />
    </Suspense>
  );
}
