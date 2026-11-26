"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

// Visual cinematográfico da home: keyframe Nano Banana (poster) + loop Veo/Google Flow.
// O poster é o LCP (servido otimizado pelo next/image); o vídeo só entra depois da
// hidratação, em quem aceita movimento e não está em modo economia de dados, e só
// aparece quando realmente começa a tocar. Se o MP4 faltar (404) ou falhar, fica o
// poster com um "Ken Burns" lento. Guia de geração: docs/HERO_VIDEO_FLOW.md.

const POSTER_SRC = "/hero-aircraft-poster.png";
const VIDEO_SRC = "/hero-aircraft.mp4";

type Mode = "still" | "video";

function prefersStill(): boolean {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return true;
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function HeroAircraft() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<Mode>("still");
  const [playing, setPlaying] = useState(false);

  // Decide no cliente (SSR sempre renderiza o poster) e acompanha mudanças da preferência.
  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      const still = prefersStill();
      if (still) setPlaying(false);
      setMode(still ? "still" : "video");
    };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Pausa o loop fora da tela para poupar CPU/bateria.
  useEffect(() => {
    const video = videoRef.current;
    if (mode !== "video" || !video || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void video.play().catch(() => undefined);
        else video.pause();
      },
      { threshold: 0.15 },
    );
    io.observe(video);
    return () => io.disconnect();
  }, [mode]);

  const showVideo = mode === "video" && playing;

  return (
    <div className={`hero-visual${showVideo ? " is-video" : ""}`} aria-hidden="true">
      <div className="hero-media">
        <Image
          className="hero-still"
          src={POSTER_SRC}
          alt=""
          fill
          priority
          sizes="(min-width: 1240px) 600px, (min-width: 960px) 48vw, 100vw"
        />
        {mode === "video" ? (
          <video
            ref={videoRef}
            className="hero-video"
            src={VIDEO_SRC}
            poster={POSTER_SRC}
            autoPlay
            loop
            muted
            playsInline
            preload="metadata"
            disablePictureInPicture
            tabIndex={-1}
            onPlaying={() => setPlaying(true)}
            onError={() => {
              setPlaying(false);
              setMode("still");
            }}
          />
        ) : null}
        <div className="hero-scrim" />
      </div>

      <div className="hero-hud">
        <span className="hero-hud-dot" />
        <span>FL380</span>
        <span className="hero-hud-sep">·</span>
        <span>MACH 0.85</span>
        <span className="hero-hud-sep hero-hud-extra">·</span>
        <span className="hero-hud-extra">HDG 047°</span>
      </div>
    </div>
  );
}
