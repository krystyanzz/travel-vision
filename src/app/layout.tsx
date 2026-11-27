import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Inter } from "next/font/google";
import { SiteHeader } from "@/components/SiteHeader";
import "./globals.css";
import "./pages.css";

// Sora Design System: Geist (display/UI) + Inter (texto corrido) + Geist Mono (números/telemetria).
const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Travel Vision | Inteligência para viajar", template: "%s · Travel Vision" },
  icons: { icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%23000'/%3E%3Cpath d='M7 22Q14 10 24 11M21 8l4 3-4 4' fill='none' stroke='%2338bdf8' stroke-width='2'/%3E%3C/svg%3E" },
  description: "Busque, compare e monitore passagens com milhas e em dinheiro, com foco no viajante brasileiro.",
};

// Dark (Sora) é o tema padrão; o ThemeToggle e o themeScript sincronizam a cor da barra do navegador.
export const viewport: Viewport = {
  themeColor: "#000000",
};

// Aplica o tema antes da primeira pintura para evitar flash: Dark (Sora) por padrão, respeitando escolha salva.
const themeScript = `(function(){var d=document.documentElement,t="dark";try{var s=localStorage.getItem("tv-theme");if(s==="dark"||s==="light")t=s}catch(e){}d.dataset.theme=t;var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",t==="light"?"#f8fafc":"#000000")})()`;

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
        <footer className="site-footer">
          <div className="container">
            <span>
              © {new Date().getFullYear()} <span translate="no">Travel Vision</span> · Inteligência para viajar
            </span>
            <span>
              Dados apenas de fontes licenciadas · <a href="/privacidade">Privacidade e LGPD</a>
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
}
