"use client";

import { Suspense, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { TelegramConnectSheet } from "./TelegramConnect";
import { TelegramIcon } from "./TelegramIcon";

function TelegramFloatingPopupInner() {
  const path = usePathname();
  const [sheetOpen, setSheetOpen] = useState(false);
  const fabRef = useRef<HTMLButtonElement>(null);

  // /explorar e /busca já têm botões contextuais dedicados ("Alertas no Telegram" / "Me avise sobre esta rota").
  if (path === "/" || path === "/explorar" || path === "/busca") return null;

  function closeSheet() {
    setSheetOpen(false);
    // Restaura o foco no gatilho assim que o botão volta a ficar visível (acessibilidade WCAG).
    requestAnimationFrame(() => {
      fabRef.current?.focus({ preventScroll: true });
    });
  }

  return (
    <>
      <aside
        className="tg-float is-minimized"
        aria-label="Alertas no Telegram"
        data-testid="telegram-floating-popup"
        hidden={sheetOpen}
      >
        <button
          ref={fabRef}
          type="button"
          className="tg-float-fab"
          onClick={() => setSheetOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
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

      {sheetOpen ? <TelegramConnectSheet onClose={closeSheet} /> : null}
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
