"use client";

import { Suspense, useEffect, useState } from "react";
import { Sheet, useMedia } from "./ui/Sheet";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { CURATED_PROMOTIONS } from "@/core/promotions";
import { Logo } from "./Logo";
import { TelegramConnectSheet } from "./TelegramConnect";
import { TelegramIcon } from "./TelegramIcon";
import { ThemeToggle } from "./ThemeToggle";
import { isCurrentNavLink, needsFullNavigation } from "./siteHeaderNav";

// "Promoções" só entra no menu quando há campanha oficial cadastrada: item de menu nunca leva a uma tela vazia.
const LINKS: { href: string; label: string; mobileLabel?: string }[] = [
  { href: "/busca", label: "Buscar voos" },
  { href: "/explorar", label: "Explorar" },
  { href: "/carteira", label: "Carteira" },
  // abre o Explorar já com o painel de alertas do Telegram aberto
  { href: "/explorar?telegram=1", label: "Alertas", mobileLabel: "Alertas no Telegram" },
  { href: "/simulador", label: "Simulador" },
  ...(CURATED_PROMOTIONS.length > 0 ? [{ href: "/radar", label: "Promoções" }] : []),
  { href: "/ferias", label: "Férias flexíveis" },
];

const ALL_HREFS = LINKS.map((link) => link.href);

function renderNavLinks(path: string, search: string, onNavigate: () => void, mobile = false) {
  return LINKS.map((link) => {
    const current = isCurrentNavLink(link.href, path, search, ALL_HREFS);
    const ariaCurrent = current ? ("page" as const) : undefined;
    const text = mobile ? (link.mobileLabel ?? link.label) : link.label;
    return needsFullNavigation(link.href, path) ? (
      // mesma página com outra query: <a> comum para recarregar e abrir o painel pedido
      <a key={link.href} href={link.href} onClick={onNavigate} aria-current={ariaCurrent}>
        {text}
      </a>
    ) : (
      <Link key={link.href} href={link.href} onClick={onNavigate} aria-current={ariaCurrent}>
        {text}
      </Link>
    );
  });
}

function HeaderNav({ path, className, onNavigate, mobile = false }: { path: string; className: string; onNavigate: () => void; mobile?: boolean }) {
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  return (
    <nav className={className} aria-label="Principal">
      {renderNavLinks(path, search, onNavigate, mobile)}
    </nav>
  );
}

function HeaderNavFallback({ path, className, onNavigate, mobile = false }: { path: string; className: string; onNavigate: () => void; mobile?: boolean }) {
  return (
    <nav className={className} aria-label="Principal">
      {renderNavLinks(path, "", onNavigate, mobile)}
    </nav>
  );
}

export function SiteHeader() {
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const desktop = useMedia("(min-width: 1024px)");
  useEffect(() => { setMenu(false); setAlertsOpen(false); }, [path, desktop]);
  useEffect(() => {
    const sync = () => setScrolled(window.scrollY >= 8);
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    return () => window.removeEventListener("scroll", sync);
  }, []);
  const closeMenu = () => setMenu(false);
  return (
    <header className={`site-header${path === "/" && !scrolled ? " at-home-top" : ""}`}>
      <div className="container site-header-inner">
        <Link href="/" className="brand" aria-label="Travel Vision, página inicial">
          <Logo size={48} />
          <span className="brand-name" translate="no">
            Travel Vision
          </span>
        </Link>
        <Suspense fallback={<HeaderNavFallback path={path} className="nav" onNavigate={closeMenu} />}>
          <HeaderNav path={path} className="nav" onNavigate={closeMenu} />
        </Suspense>
        <div className="site-header-actions">
          <Link href="/explorar" className="btn btn-primary header-cta">
            Ver ofertas ao vivo →
          </Link>
          <button
            type="button"
            className="m-header-alerts"
            onClick={() => setAlertsOpen(true)}
            aria-haspopup="dialog"
            aria-label="Alertas no Telegram"
          >
            <TelegramIcon size={16} />
            <span>Alertas</span>
          </button>
          <ThemeToggle />
          <button className="menu-trigger" type="button" aria-expanded={menu} aria-controls="mobile-navigation" onClick={() => setMenu(true)}>
            <span aria-hidden="true">☰</span> Menu
          </button>
          {menu && !desktop && <Sheet id="mobile-navigation" label="Menu" onClose={closeMenu}>
            <Suspense fallback={<HeaderNavFallback path={path} className="menu-links" onNavigate={closeMenu} mobile />}>
              <HeaderNav path={path} className="menu-links" onNavigate={closeMenu} mobile />
            </Suspense>
          </Sheet>}
          {alertsOpen ? <TelegramConnectSheet onClose={() => setAlertsOpen(false)} /> : null}
        </div>
      </div>
    </header>
  );
}
