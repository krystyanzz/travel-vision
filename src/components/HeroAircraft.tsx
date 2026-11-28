"use client";

import { useEffect, useRef, useState } from "react";
import { getImageProps } from "next/image";
import { useMedia } from "./ui/Sheet";

const poster = getImageProps({ src: "/hero-aircraft-poster.png", alt: "", width: 1920, height: 1080, sizes: "100vw" }).props;

export function HeroAircraft() {
  const motion = useMedia("(min-width: 960px) and (prefers-reduced-motion: no-preference)");
  const videoRef = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [saveData, setSaveData] = useState(true);
  const userResumedRef = useRef(false);

  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
    const sync = () => setSaveData(Boolean(connection?.saveData));
    sync();
    connection?.addEventListener("change", sync);
    try { setPaused(sessionStorage.getItem("tv-video-paused") === "true"); } catch {}
    return () => connection?.removeEventListener("change", sync);
  }, []);

  const enabled = motion && !saveData;

  // Chegada suave (~3,6 s em câmera lenta) que congela no melhor quadro — ou assim que o usuário foca na busca.
  useEffect(() => {
    const video = videoRef.current;
    if (!enabled || !video) { setPlaying(false); return; }
    video.playbackRate = 0.72;

    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const freezeSoftly = () => {
      if (userResumedRef.current) return;
      video.pause();
      setPaused(true);
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".assistant, .hero-form")) freezeSoftly();
    };
    document.addEventListener("focusin", onFocusIn);

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !paused) {
        void video.play().then(() => {
          if (!userResumedRef.current && !settleTimer) {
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
  }, [enabled, paused]);

  return <div className={`hero-backdrop${enabled && playing ? " is-video" : ""}`}>
    <link rel="preload" as="image" media="(min-width: 960px)" imageSrcSet={poster.srcSet} imageSizes={poster.sizes} />
    <>
      <div className="hero-media" aria-hidden="true">
        <picture>
          <source media="(min-width: 960px)" srcSet={poster.srcSet} sizes={poster.sizes} />
          <img className="hero-still" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" alt="" />
        </picture>
        {enabled && <video ref={videoRef} className="hero-video" src="/hero-aircraft.mp4"
          muted playsInline loop disablePictureInPicture tabIndex={-1} onPlaying={() => setPlaying(true)} onError={() => setPlaying(false)} />}
      </div>
      <div className="hero-grade" />
      <div className="container hero-hud-rail"><div className="hero-hud">
        <span className="telemetry" aria-hidden="true"><i className="hero-hud-dot" /> FL380 · MACH 0.85 · HDG 047°</span>
        {enabled && <button className="video-toggle" type="button" aria-pressed={paused}
          aria-label={paused ? "Retomar vídeo de fundo" : "Pausar vídeo de fundo"}
          onClick={() => {
            const nextPaused = !paused;
            userResumedRef.current = !nextPaused;
            setPaused(nextPaused);
            try { sessionStorage.setItem("tv-video-paused", String(nextPaused)); } catch {}
          }}><span aria-hidden="true">{paused ? "▶" : "Ⅱ"}</span></button>}
      </div></div>
    </>
    <div className="hero-horizon" />
  </div>;
}
