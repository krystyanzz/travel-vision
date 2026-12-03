import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Travel Vision",
    short_name: "Travel Vision",
    description: "Compare preços reais de passagens e descubra quando vale usar milhas ou dinheiro.",
    start_url: "/",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#0ea5e9",
    lang: "pt-BR",
  };
}
