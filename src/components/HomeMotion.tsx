"use client";

import { useEffect, useRef } from "react";

/**
 * Movimento contido na Home: mantém apenas o dolly sutil do avião no hero e a entrada
 * discreta das seções (sem apagar título/busca ao rolar e sem holofote de cursor).
 */
export function HomeMotion() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const hero = marker.current?.closest<HTMLElement>(".hero");
    if (!hero) return;
    const desktop = matchMedia("(min-width: 960px) and (prefers-reduced-motion: no-preference)");
    const entries = document.querySelectorAll<HTMLElement>(".features .feature, .hubs, .trust");
    let frame = 0;
    let observer: IntersectionObserver | undefined;
    const scroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const progress = Math.max(0, Math.min(1, -hero.getBoundingClientRect().top / hero.offsetHeight));
        hero.style.setProperty("--dolly", String(Math.min(1, progress / 0.7)));
      });
    };
    function reset() {
      cancelAnimationFrame(frame);
      frame = 0;
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", scroll);
      observer?.disconnect();
      entries.forEach((el) => el.classList.remove("await-reveal"));
    }
    function configure() {
      reset();
      if (!desktop.matches) return;
      observer = new IntersectionObserver((items) =>
        items.forEach((item) => {
          if (item.isIntersecting) {
            item.target.classList.remove("await-reveal");
            observer?.unobserve(item.target);
          }
        }),
      );
      entries.forEach((el) => {
        el.classList.add("await-reveal");
        observer!.observe(el);
      });
      if (!CSS.supports("animation-timeline: scroll()")) {
        scroll();
        window.addEventListener("scroll", scroll, { passive: true });
        window.addEventListener("resize", scroll);
      }
    }
    configure();
    desktop.addEventListener("change", configure);
    return () => {
      reset();
      desktop.removeEventListener("change", configure);
    };
  }, []);
  return <span hidden ref={marker} />;
}
