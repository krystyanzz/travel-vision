import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Inter } from "next/font/google";
import { MobileTabBar } from "@/components/MobileTabBar";
import { SiteHeader } from "@/components/SiteHeader";
import { TelegramFloatingPopup } from "@/components/TelegramFloatingPopup";
import "./globals.css";
import "./pages.css";
import "./desktop-editorial.css";
import "./mobile-app.css";

// Sora Design System: Geist (display/UI) + Inter (texto corrido) + Geist Mono (números/telemetria).
const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

const SITE_URL = (process.env.APP_BASE_URL || "https://travel-vision.vercel.app").replace(/\/+$/, "");

export const metadata: Metadata = {
  metadataBase: (() => {
    try {
      return new URL(SITE_URL);
    } catch {
      return new URL("https://travel-vision.vercel.app");
    }
  })(),
  title: { default: "Travel Vision | Milhas e dinheiro no mesmo radar", template: "%s · Travel Vision" },
  icons: { icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%23000'/%3E%3Cpath d='M7 22Q14 10 24 11M21 8l4 3-4 4' fill='none' stroke='%2338bdf8' stroke-width='2'/%3E%3C/svg%3E" },
  description: "Compare preços reais de passagens e descubra quando vale usar milhas ou dinheiro. Feito para o viajante brasileiro que acumula pontos.",
  alternates: { canonical: "./" },
  // Sem title/description aqui de propósito: o Next preenche og:title e og:description com o title e a description
  // de cada rota. As páginas não redefinem openGraph, porque o Next troca o objeto inteiro e perderia locale, tipo e imagem.
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: "Travel Vision",
    images: [{ url: "/hero-aircraft-poster.png", width: 1066, height: 600, alt: "Avião comercial em voo de cruzeiro acima das nuvens" }],
  },
};

// Segue a preferência do sistema (claro/escuro) quando não há escolha salva; viewport-fit=cover ativa safe-areas nativas.
export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f6f8" },
    { media: "(prefers-color-scheme: dark)", color: "#07090d" },
  ],
};

// Aplica o tema antes da primeira pintura para evitar flash:
// respeita escolha salva em localStorage ("tv-theme"); sem escolha salva, segue a preferência do sistema (claro/escuro).
const themeScript = `(function(){var d=document.documentElement,t="dark";try{var s=localStorage.getItem("tv-theme");if(s==="dark"||s==="light"){t=s}else if(window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches){t="light"}}catch(e){}d.dataset.theme=t;var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",t==="light"?"#f5f6f8":"#07090d")})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="pt-BR"
      data-theme="dark"
      className={`${geist.variable} ${inter.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <a href="#conteudo" className="visually-hidden skip-link">
          Pular para o conteúdo
        </a>
        <SiteHeader />
        <main id="conteudo">{children}</main>
        <TelegramFloatingPopup />
        <MobileTabBar />
        <footer className="site-footer">
          <div className="container">
            <span>
              © {new Date().getFullYear()} <span translate="no">Travel Vision</span> · Inteligência para viajar
            </span>
            <span>
              Dados apenas de fontes licenciadas · <a href="/sobre">Sobre</a> · <a href="/termos">Termos</a> ·{" "}
              <a href="/privacidade">Privacidade e LGPD</a>
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
}
