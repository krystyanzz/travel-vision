"use client";

import { Suspense, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { TelegramConnectSheet } from "./TelegramConnect";
import { TelegramIcon } from "./TelegramIcon";

function TelegramFloatingPopupInner() {
  const path = usePathname();
  const searchParams = useSearchParams();
  const exploreSheetActive = path === "/explorar" && searchParams.get("telegram") === "1";
  const [sheetOpen, setSheetOpen] = useState(false);

  if (exploreSheetActive) return null;

  return (
    <>
      {!sheetOpen && (
        <aside className="tg-float is-minimized" aria-label="Alertas no Telegram" data-testid="telegram-floating-popup">
          <button
            type="button"
            className="tg-float-fab"
            onClick={() => setSheetOpen(true)}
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
        </aside>
      )}

      {sheetOpen ? <TelegramConnectSheet onClose={() => setSheetOpen(false)} /> : null}
    </>
  );
}

/** Pílula flutuante do bot do Telegram presente em todas as páginas, sem obstruir ofertas ou formulários. */
export function TelegramFloatingPopup() {
  return (
    <Suspense fallback={null}>
      <TelegramFloatingPopupInner />
    </Suspense>
  );
}
