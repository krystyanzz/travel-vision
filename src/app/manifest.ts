import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Travel Vision",
    short_name: "Travel Vision",
    description: "Compare preços reais de passagens e descubra quando vale usar milhas ou dinheiro.",
    start_url: "/",
    display: "standalone",
    background_color: "#060a12",
    theme_color: "#0ea5e9",
    lang: "pt-BR",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
