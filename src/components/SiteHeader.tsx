"use client";

import { useEffect, useState } from "react";
import { Sheet, useMedia } from "./ui/Sheet";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CURATED_PROMOTIONS } from "@/core/promotions";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { isCurrentNavLink, needsFullNavigation } from "./siteHeaderNav";

// "Promoções" só entra no menu quando há campanha oficial cadastrada: item de menu nunca leva a uma tela vazia.
const LINKS = [
  { href: "/busca", label: "Buscar voos" },
  { href: "/explorar", label: "Explorar" },
  // abre o Explorar já com o painel de alertas do Telegram aberto
  { href: "/explorar?telegram=1", label: "Alertas" },
  { href: "/carteira", label: "Carteira" },
  { href: "/simulador", label: "Simulador" },
  ...(CURATED_PROMOTIONS.length > 0 ? [{ href: "/radar", label: "Promoções" }] : []),
  { href: "/ferias", label: "Férias flexíveis" },
];

export function SiteHeader() {
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const desktop = useMedia("(min-width: 1024px)");
  useEffect(() => { setMenu(false); }, [path, desktop]);
  useEffect(() => {
    const sync = () => setScrolled(window.scrollY >= 8);
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    return () => window.removeEventListener("scroll", sync);
  }, []);
  const links = LINKS.map(link =>
    needsFullNavigation(link.href, path) ? (
      // mesma página com outra query: <a> comum para recarregar e abrir o painel pedido
      <a key={link.href} href={link.href}>{link.label}</a>
    ) : (
      <Link key={link.href} href={link.href} onClick={() => setMenu(false)} aria-current={isCurrentNavLink(link.href, path) ? "page" : undefined}>{link.label}</Link>
    ),
  );
  return (
    <header className={`site-header${path === "/" && !scrolled ? " at-home-top" : ""}`}>
      <div className="container site-header-inner">
        <Link href="/" className="brand" aria-label="Travel Vision, página inicial">
          <Logo size={36} />
          <span className="brand-name" translate="no">
            Travel Vision
          </span>
        </Link>
        <nav className="nav" aria-label="Principal">
          {links}
        </nav>
        <div className="site-header-actions">
          <ThemeToggle />
          <button className="menu-trigger" type="button" aria-expanded={menu} aria-controls="mobile-navigation" onClick={() => setMenu(true)}>
            <span aria-hidden="true">☰</span> Menu
          </button>
          {menu && !desktop && <Sheet id="mobile-navigation" label="Menu" onClose={() => setMenu(false)}>
            <nav className="menu-links" aria-label="Principal">{links}</nav>
          </Sheet>}
        </div>
      </div>
    </header>
  );
}
