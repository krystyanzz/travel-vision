import type { MetadataRoute } from "next";

const BASE_URL = (process.env.APP_BASE_URL || "https://travel-vision.vercel.app").replace(/\/+$/, "");

export default function sitemap(): MetadataRoute.Sitemap {
  const routes: { path: string; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"]; priority: number }[] = [
    { path: "/", changeFrequency: "daily", priority: 1.0 },
    { path: "/busca", changeFrequency: "daily", priority: 0.9 },
    { path: "/explorar", changeFrequency: "hourly", priority: 0.9 },
    { path: "/ferias", changeFrequency: "daily", priority: 0.85 },
    { path: "/simulador", changeFrequency: "weekly", priority: 0.75 },
    { path: "/carteira", changeFrequency: "weekly", priority: 0.7 },
    { path: "/radar", changeFrequency: "daily", priority: 0.7 },
    { path: "/promocoes", changeFrequency: "daily", priority: 0.75 },
    { path: "/sobre", changeFrequency: "monthly", priority: 0.5 },
    { path: "/termos", changeFrequency: "monthly", priority: 0.3 },
    { path: "/privacidade", changeFrequency: "monthly", priority: 0.3 },
  ];

  return routes.map((route) => ({
    url: `${BASE_URL}${route.path}`,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
