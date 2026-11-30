"use client";

import { Suspense, useState } from "react";
import { usePathname } from "next/navigation";
import { TelegramConnectSheet } from "./TelegramConnect";
import { TelegramIcon } from "./TelegramIcon";

function TelegramFloatingPopupInner() {
  const path = usePathname();
  const [sheetOpen, setSheetOpen] = useState(false);

  // /explorar e /busca já têm botões contextuais dedicados ("Alertas no Telegram" / "Me avise sobre esta rota").
  if (path === "/explorar" || path === "/busca") return null;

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
              <TelegramIcon size={22} />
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
