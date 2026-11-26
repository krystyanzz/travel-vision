"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";

const LINKS = [
  { href: "/busca", label: "Buscar voos" },
  { href: "/explorar", label: "Explorar" },
  { href: "/carteira", label: "Carteira" },
  { href: "/simulador", label: "Simulador" },
  { href: "/radar", label: "Promoções" },
  { href: "/ferias", label: "Férias flexíveis" },
];

export function SiteHeader() {
  const path = usePathname();
  return (
    <header className="site-header">
      <div className="container site-header-inner">
        <Link href="/" className="brand" aria-label="Travel Vision, página inicial">
          <Logo size={26} />
          <span className="brand-name" translate="no">
            Travel Vision
          </span>
        </Link>
        <nav className="nav" aria-label="Principal">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} aria-current={path.startsWith(l.href) ? "page" : undefined}>
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="site-header-actions">
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
