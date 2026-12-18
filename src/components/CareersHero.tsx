"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, Pause, Play } from "lucide-react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { FactoryLight } from "./FactoryLight";

gsap.registerPlugin(useGSAP);

const frames = [
  { file: "inspection", title: "Board inspection", alt: "An engineer in safety glasses inspecting the components on a circuit board" },
  { file: "placement", title: "Precision assembly", alt: "A pick-and-place machine positioning a component on a circuit board" },
  { file: "lighting", title: "Light testing", alt: "A technician checking a row of illuminated LED bulbs at a test station" },
] as const;

const shotLength = 7;

export function CareersHero({ count }: { count: number }) {
  const root = useRef<HTMLElement>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [visible, setVisible] = useState(true);
  const running = !paused && !reduced && visible;
  const reels = useRef<gsap.core.Timeline[]>([]);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useGSAP(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setReduced(motion.matches);
    updateMotion();
    let inView = true;
    const updateVisibility = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      updateVisibility();
    });
    observer.observe(root.current!);
    motion.addEventListener("change", updateMotion);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", updateMotion);
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, { scope: root });

  useGSAP(() => {
    if (reduced || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const bar = root.current!.querySelector<HTMLElement>(".shot-time");
    const shots = root.current!.querySelectorAll<HTMLElement>(".factory-shot");
    reels.current = Array.from(shots, (shot, scene) => {
      const camera = shot.querySelector(".shot-camera");
      const lights = shot.querySelectorAll(".bloom");
      const tracks = shot.querySelectorAll(".charge");
      const timeline = gsap.timeline({
        paused: true,
        onUpdate: () => {
          if (bar) bar.style.transform = `scaleX(${timeline.progress()})`;
        },
        onComplete: () => setIndex(i => (i + 1) % frames.length),
      });
      const pullBack = scene === 1;
      timeline
        .fromTo(camera, { scale: pullBack ? 1.13 : 1.01 }, {
          scale: pullBack ? 1.01 : 1.105, duration: shotLength, ease: "sine.inOut",
        }, 0)
        .fromTo(shot.querySelectorAll(".fibre-spark"), { strokeDashoffset: 20 }, {
          strokeDashoffset: -103, duration: 3.25, ease: "sine.inOut", stagger: .13, yoyo: true, repeat: 1,
        }, 0)
        .fromTo(shot.querySelector(".glint"), { strokeDashoffset: 24 }, {
          strokeDashoffset: -105, duration: 1.6, ease: "power2.inOut",
        }, 0.9)
        .fromTo(lights, { opacity: 0, scale: .55, transformOrigin: "50% 50%" }, {
          scale: 1, opacity: .84, duration: .86, stagger: scene === 2 ? .22 : .15,
          ease: "sine.inOut", yoyo: true, repeat: 1,
        }, 1.65);
      if (tracks.length) {
        timeline.fromTo(tracks, { strokeDashoffset: 40 }, {
          strokeDashoffset: -105, duration: 1.65, stagger: .065, ease: "power2.inOut",
          repeat: 1, repeatDelay: .42, yoyo: true,
        }, 2.15);
      }
      return timeline;
    });
    return () => {
      reels.current = [];
      bar?.style.removeProperty("transform");
    };
  }, { scope: root, dependencies: [reduced], revertOnUpdate: true });

  useGSAP(() => {
    reels.current.forEach((timeline, i) => {
      if (i === index) timeline.pause(0);
      else timeline.pause();
    });
  }, { dependencies: [index, reduced] });

  useGSAP(() => {
    reels.current[index]?.paused(!running);
  }, { dependencies: [index, running, reduced] });

  function move(delta: number) {
    setIndex(i => (i + delta + frames.length) % frames.length);
  }

  return (
    <section ref={root} className="hero" aria-label="Careers at Quantum Forge Labs"
      onTouchStart={e => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
      onTouchEnd={e => {
        if (!touch.current) return;
        const dx = e.changedTouches[0].clientX - touch.current.x;
        const dy = e.changedTouches[0].clientY - touch.current.y;
        if (Math.abs(dx) > Math.max(55, Math.abs(dy) * 1.5)) move(dx > 0 ? -1 : 1);
        touch.current = null;
      }}>
      <div className="hero-images">
        {frames.map((frame, i) => (
          <div key={frame.file} className={`factory-shot ${frame.file} ${i === index ? "in-frame" : ""}`}
            aria-hidden={i !== index}>
            <div className="shot-frame">
              <div className="shot-camera">
                <img src={`/images/${frame.file}.webp`} alt={frame.alt}
                  fetchPriority={i === 0 ? "high" : "low"} />
                <FactoryLight scene={frame.file} />
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="wrap hero-layout">
        <div className="hero-copy">
          <p className="eyebrow">Careers at Quantum Forge Labs</p>
          <h1><span><span>Build the future</span></span> <span><span>of electronics<span className="period">.</span></span></span></h1>
          <p className="hero-deck">Join our team in Enugu, Nigeria, designing and building lighting and connectivity products for everyday life.</p>
          <Link className="action" href={count ? "/jobs" : "#work"}>
            {count ? "Explore open roles" : "Explore our work"} <ArrowUpRight size={21} />
          </Link>
        </div>
        <div className="hero-controls">
          <a href="#openings" className="scroll-link"><ArrowDown size={17} /> <span>Scroll to explore</span></a>
          <div className="gallery" role="group" aria-label="Factory scenes">
            <span key={index} className="shot-name">{frames[index].title}</span>
            <div className="progress" aria-hidden="true">
              0{index + 1}<span><i className="shot-time" /></span>03
            </div>
            {!reduced && <button aria-label={paused ? "Play factory scenes" : "Pause factory scenes"}
              onClick={() => setPaused(p => !p)}>{paused ? <Play size={16} fill="currentColor"/> : <Pause size={16} fill="currentColor"/>}</button>}
            <button aria-label="Previous image" onClick={() => move(-1)}><ArrowLeft size={20}/></button>
            <button aria-label="Next image" onClick={() => move(1)}><ArrowRight size={20}/></button>
          </div>
        </div>
      </div>
    </section>
  );
}
