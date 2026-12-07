"use client";

import { useEffect, useRef, useState } from "react";
import { getImageProps } from "next/image";
import { useMedia } from "./ui/Sheet";

const poster = getImageProps({ src: "/hero-aircraft-poster.png", alt: "", width: 1920, height: 1080, sizes: "100vw" }).props;
const mobilePoster = getImageProps({
  src: "/hero-aircraft-poster.png",
  alt: "",
  width: 1920,
  height: 1080,
  sizes: "(max-width: 540px) 590px, 100vw",
}).props;

export function HeroAircraft() {
  const motion = useMedia("(min-width: 960px) and (prefers-reduced-motion: no-preference)");
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [saveData, setSaveData] = useState(true);

  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
    const sync = () => setSaveData(Boolean(connection?.saveData));
    sync();
    connection?.addEventListener("change", sync);
    return () => connection?.removeEventListener("change", sync);
  }, []);

  const enabled = motion && !saveData;

  // Chegada suave (~3,6 s em câmera lenta) que congela no melhor quadro — ou assim que o usuário foca na busca.
  useEffect(() => {
    const video = videoRef.current;
    if (!enabled || !video) { setPlaying(false); return; }
    video.playbackRate = 0.72;

    let settled = false;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const freezeSoftly = () => {
      settled = true;
      video.pause();
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".assistant, .hero-form")) freezeSoftly();
    };
    document.addEventListener("focusin", onFocusIn);

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !settled) {
        void video.play().then(() => {
          if (!settled && !settleTimer) {
            settleTimer = setTimeout(freezeSoftly, 3600);
          }
        }).catch(() => {});
      } else {
        video.pause();
      }
    });
    observer.observe(video);

    return () => {
      if (settleTimer) clearTimeout(settleTimer);
      document.removeEventListener("focusin", onFocusIn);
      observer.disconnect();
    };
  }, [enabled]);

  return <div className={`hero-backdrop${enabled && playing ? " is-video" : ""}`}>
    <link rel="preload" as="image" fetchPriority="high" media="(min-width: 960px)" imageSrcSet={poster.srcSet} imageSizes={poster.sizes} />
    <link rel="preload" as="image" fetchPriority="high" media="(min-width: 769px) and (max-width: 959px)" imageSrcSet={mobilePoster.srcSet} imageSizes={mobilePoster.sizes} />
    <>
      <div className="hero-media" aria-hidden="true">
        <picture>
          <source media="(min-width: 960px)" srcSet={poster.srcSet} sizes={poster.sizes} />
          <source media="(min-width: 769px) and (max-width: 959px)" srcSet={mobilePoster.srcSet} sizes={mobilePoster.sizes} />
          <img className="hero-still" fetchPriority="high" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" width={1920} height={1080} alt="" />
        </picture>
        {enabled && <video ref={videoRef} className="hero-video" src="/hero-aircraft.mp4"
          muted playsInline disablePictureInPicture tabIndex={-1} onPlaying={() => setPlaying(true)} onError={() => setPlaying(false)} />}
      </div>
      <div className="hero-grade" />
    </>
    <div className="hero-horizon" />
  </div>;
}
