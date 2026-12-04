"use client";

import Link from "next/link";
import { useState } from "react";
import { TelegramConnectSheet } from "./TelegramConnect";
import { TelegramIcon } from "./TelegramIcon";

/**
 * Barra compacta de atalhos rápidos exibida apenas no mobile (<= 768px),
 * substituindo os blocos institucionais longos da Home com acesso em 1 toque.
 */
export function MobileHomeShortcuts() {
  const [telegramOpen, setTelegramOpen] = useState(false);

  return (
    <>
      <section className="m-home-shortcuts" aria-label="Atalhos rápidos">
        <div className="container">
          <div className="m-shortcuts-grid">
            <Link href="/simulador" className="m-shortcut-tile">
              <span className="m-shortcut-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <rect x="4" y="3" width="16" height="18" rx="3" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M8 7.5h8M8 12h3M13 12h3M8 16h3M13 16h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </span>
              <span>Simulador</span>
            </Link>

            <Link href="/carteira" className="m-shortcut-tile">
              <span className="m-shortcut-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <rect x="3" y="6" width="18" height="13" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M16 12.5h5M3 9.5h18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </span>
              <span>Carteira</span>
            </Link>

            <button
              type="button"
              className="m-shortcut-tile"
              onClick={() => setTelegramOpen(true)}
              aria-haspopup="dialog"
            >
              <span className="m-shortcut-icon m-shortcut-icon-tg" aria-hidden="true">
                <TelegramIcon size={19} />
              </span>
              <span>Alertas</span>
            </button>

            <Link href="/radar" className="m-shortcut-tile">
              <span className="m-shortcut-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <path d="M12 3v3M12 18v3M3 12h3M18 12h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  <circle cx="12" cy="12" r="5" stroke="currentColor" strokeWidth="1.8" />
                </svg>
              </span>
              <span>Radar</span>
            </Link>
          </div>
        </div>
      </section>

      {telegramOpen ? <TelegramConnectSheet onClose={() => setTelegramOpen(false)} /> : null}
    </>
  );
}
