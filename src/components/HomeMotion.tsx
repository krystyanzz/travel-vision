"use client";

import { useEffect, useRef } from "react";

export function HomeMotion() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const hero = marker.current?.closest<HTMLElement>(".hero");
    if (!hero) return;
    const desktop = matchMedia("(min-width: 960px) and (prefers-reduced-motion: no-preference)");
    const pointer = matchMedia("(hover: hover) and (pointer: fine)");
    const cards = document.querySelectorAll<HTMLElement>(".features .feature");
    const entries = document.querySelectorAll<HTMLElement>(".home-breakeven, .features .feature, .hubs, .trust");
    let frame = 0;
    let observer: IntersectionObserver | undefined;
    const scroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const progress = Math.max(0, Math.min(1, -hero.getBoundingClientRect().top / hero.offsetHeight));
        hero.style.setProperty("--dolly", String(Math.min(1, progress / 0.7)));
        hero.style.setProperty("--lift", String(Math.max(0, Math.min(1, (progress - 0.35) / 0.35))));
      });
    };
    const sheen = (event: PointerEvent) => {
      const card = event.currentTarget as HTMLElement;
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--spot-x", event.clientX - rect.left + "px");
      card.style.setProperty("--spot-y", event.clientY - rect.top + "px");
    };
    function reset() {
      cancelAnimationFrame(frame);
      frame = 0;
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", scroll);
      observer?.disconnect();
      entries.forEach((el) => el.classList.remove("await-reveal"));
      cards.forEach((el) => el.removeEventListener("pointermove", sheen));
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
      if (pointer.matches) cards.forEach((el) => el.addEventListener("pointermove", sheen));
      if (!CSS.supports("animation-timeline: scroll()")) {
        scroll();
        window.addEventListener("scroll", scroll, { passive: true });
        window.addEventListener("resize", scroll);
      }
    }
    configure();
    desktop.addEventListener("change", configure);
    pointer.addEventListener("change", configure);
    return () => {
      reset();
      desktop.removeEventListener("change", configure);
      pointer.removeEventListener("change", configure);
    };
  }, []);
  return <span hidden ref={marker} />;
}
