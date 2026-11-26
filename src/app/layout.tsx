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
  description: "Busque, compare e monitore passagens com milhas e em dinheiro, com foco no viajante brasileiro.",
};

// Dark (Sora) é o tema padrão; o ThemeToggle e o themeScript sincronizam a cor da barra do navegador.
export const viewport: Viewport = {
  themeColor: "#000000",
};

// Aplica o tema antes da primeira pintura para evitar flash: Dark (Sora) por padrão, respeitando escolha salva.
const themeScript = `(function(){var d=document.documentElement,t="dark";try{var s=localStorage.getItem("tv-theme");if(s==="dark"||s==="light")t=s}catch(e){}d.dataset.theme=t;var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",t==="light"?"#f5f7fa":"#000000")})()`;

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
