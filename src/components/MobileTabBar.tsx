"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { activeMobileTab, type MobileTabId } from "./mobileNav";
import { TelegramConnectSheet } from "./TelegramConnect";
import { TelegramIcon } from "./TelegramIcon";
import { Sheet } from "./ui/Sheet";

function TabIcon({ id, active }: { id: MobileTabId; active: boolean }) {
  const sw = active ? 2.1 : 1.75;
  switch (id) {
    case "home":
      return (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M3.5 10.75L12 3.75l8.5 7v8.75a1.5 1.5 0 0 1-1.5 1.5h-4.75v-5.5a1.25 1.25 0 0 0-1.25-1.25h-2a1.25 1.25 0 0 0-1.25 1.25V21H5a1.5 1.5 0 0 1-1.5-1.5v-8.75Z"
            fill={active ? "currentColor" : "none"}
            fillOpacity={active ? 0.16 : 0}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "busca":
      return (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle
            cx="11"
            cy="11"
            r="6.75"
            fill={active ? "currentColor" : "none"}
            fillOpacity={active ? 0.14 : 0}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path d="M16.25 16.25L20.5 20.5" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case "explorar":
      return (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle
            cx="12"
            cy="12"
            r="8.75"
            fill={active ? "currentColor" : "none"}
            fillOpacity={active ? 0.14 : 0}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path
            d="M15.4 8.6l-2 5-5 2 2-5 5-2Z"
            fill={active ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
        </svg>
      );
    case "ferias":
      return (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect
            x="3.5"
            y="5.5"
            width="17"
            height="15"
            rx="2.5"
            fill={active ? "currentColor" : "none"}
            fillOpacity={active ? 0.14 : 0}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path d="M8 3.25v3.5M16 3.25v3.5M3.5 10.25h17" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
        </svg>
      );
    case "mais":
      return (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect
            x="4"
            y="4"
            width="6.5"
            height="6.5"
            rx="1.75"
            fill={active ? "currentColor" : "none"}
            fillOpacity={active ? 0.2 : 0}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <rect
            x="13.5"
            y="4"
            width="6.5"
            height="6.5"
            rx="1.75"
            fill={active ? "currentColor" : "none"}
            fillOpacity={active ? 0.2 : 0}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <rect
            x="4"
            y="13.5"
            width="6.5"
            height="6.5"
            rx="1.75"
            fill={active ? "currentColor" : "none"}
            fillOpacity={active ? 0.2 : 0}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <rect
            x="13.5"
            y="13.5"
            width="6.5"
            height="6.5"
            rx="1.75"
            fill={active ? "currentColor" : "none"}
            fillOpacity={active ? 0.2 : 0}
            stroke="currentColor"
            strokeWidth={sw}
          />
        </svg>
      );
  }
}

const PRIMARY_TABS: { id: Exclude<MobileTabId, "mais">; href: string; label: string }[] = [
  { id: "home", href: "/", label: "Início" },
  { id: "busca", href: "/busca", label: "Buscar" },
  { id: "explorar", href: "/explorar", label: "Explorar" },
  { id: "ferias", href: "/ferias", label: "Férias" },
];

export function MobileTabBar() {
  const pathname = usePathname() || "/";
  const activeTab = activeMobileTab(pathname);
  const [moreOpen, setMoreOpen] = useState(false);
  const [telegramOpen, setTelegramOpen] = useState(false);

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  function openTelegramFromMore() {
    setMoreOpen(false);
    setTelegramOpen(true);
  }

  return (
    <>
      <nav className="m-tabbar" aria-label="Navegação inferior">
        {PRIMARY_TABS.map((tab) => {
          const active = activeTab === tab.id && !moreOpen;
          return (
            <Link
              key={tab.id}
              href={tab.href}
              className={`m-tabbar-item${active ? " is-active" : ""}`}
              aria-current={active ? "page" : undefined}
            >
              <TabIcon id={tab.id} active={active} />
              <span>{tab.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          className={`m-tabbar-item${activeTab === "mais" || moreOpen ? " is-active" : ""}`}
          aria-expanded={moreOpen}
          aria-controls="mobile-more-sheet"
          onClick={() => setMoreOpen(true)}
        >
          <TabIcon id="mais" active={activeTab === "mais" || moreOpen} />
          <span>Mais</span>
        </button>
      </nav>

      {moreOpen ? (
        <Sheet id="mobile-more-sheet" label="Ferramentas" onClose={() => setMoreOpen(false)} className="m-more-sheet">
          <div className="m-more-list">
            <Link
              href="/simulador"
              className={`m-more-row${pathname === "/simulador" ? " is-current" : ""}`}
              onClick={() => setMoreOpen(false)}
            >
              <span className="m-more-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <rect x="4" y="3" width="16" height="18" rx="3" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M8 7.5h8M8 12h3M13 12h3M8 16h3M13 16h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </span>
              <span className="m-more-copy">
                <strong>Simulador de milhas</strong>
                <small>Custo do milheiro e milhas vs. dinheiro</small>
              </span>
              <span className="m-more-chevron" aria-hidden="true">›</span>
            </Link>

            <Link
              href="/carteira"
              className={`m-more-row${pathname === "/carteira" ? " is-current" : ""}`}
              onClick={() => setMoreOpen(false)}
            >
              <span className="m-more-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <rect x="3" y="6" width="18" height="13" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M16 12.5h5M3 9.5h18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </span>
              <span className="m-more-copy">
                <strong>Minha carteira</strong>
                <small>Saldos e caminhos de transferência</small>
              </span>
              <span className="m-more-chevron" aria-hidden="true">›</span>
            </Link>

            <button type="button" className="m-more-row" onClick={openTelegramFromMore}>
              <span className="m-more-icon m-more-icon-tg" aria-hidden="true">
                <TelegramIcon size={19} />
              </span>
              <span className="m-more-copy">
                <strong>Alertas no Telegram</strong>
                <small>Aviso na hora quando surgir tarifa</small>
              </span>
              <span className="m-more-chevron" aria-hidden="true">›</span>
            </button>

            <Link
              href="/promocoes"
              className={`m-more-row${pathname === "/promocoes" || pathname === "/radar" ? " is-current" : ""}`}
              onClick={() => setMoreOpen(false)}
            >
              <span className="m-more-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <path d="M12 3v3M12 18v3M3 12h3M18 12h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  <circle cx="12" cy="12" r="5" stroke="currentColor" strokeWidth="1.8" />
                </svg>
              </span>
              <span className="m-more-copy">
                <strong>Radar de bônus</strong>
                <small>Campanhas oficiais dos programas</small>
              </span>
              <span className="m-more-chevron" aria-hidden="true">›</span>
            </Link>

            <Link
              href="/privacidade"
              className={`m-more-row m-more-row-subtle${pathname === "/privacidade" ? " is-current" : ""}`}
              onClick={() => setMoreOpen(false)}
            >
              <span className="m-more-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M12 3l7 3v5c0 4.6-2.9 8.4-7 10-4.1-1.6-7-5.4-7-10V6l7-3Z"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <span className="m-more-copy">
                <strong>Privacidade e LGPD</strong>
                <small>Fontes oficiais e exclusão de dados</small>
              </span>
              <span className="m-more-chevron" aria-hidden="true">›</span>
            </Link>
          </div>
        </Sheet>
      ) : null}

      {telegramOpen ? <TelegramConnectSheet onClose={() => setTelegramOpen(false)} /> : null}
    </>
  );
}
