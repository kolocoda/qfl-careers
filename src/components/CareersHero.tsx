"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";

const frames = [
  { file: "inspection", alt: "An engineer in safety glasses inspecting the components on a circuit board" },
  { file: "placement", alt: "A pick-and-place machine positioning a component on a circuit board" },
  { file: "lighting", alt: "A technician checking a row of illuminated LED bulbs at a test station" },
];

export function CareersHero({ count }: { count: number }) {
  const [index, setIndex] = useState(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  function move(delta: number) {
    setIndex(i => (i + delta + frames.length) % frames.length);
  }

  return (
    <section className="hero" aria-label="Careers at Quantum Forge Labs"
      onTouchStart={e => { touch.current = {x: e.touches[0].clientX, y: e.touches[0].clientY}; }}
      onTouchEnd={e => {
        if (!touch.current) return;
        const dx = e.changedTouches[0].clientX - touch.current.x;
        const dy = e.changedTouches[0].clientY - touch.current.y;
        if (Math.abs(dx) > Math.max(55, Math.abs(dy) * 1.5)) move(dx > 0 ? -1 : 1);
        touch.current = null;
      }}>
      <div className="hero-images">
        {frames.map((frame, i) => (
          <img key={frame.file} src={`/images/${frame.file}.webp`} alt={frame.alt}
            fetchPriority={i === 0 ? "high" : "low"} aria-hidden={i !== index}
            className={i === index ? "in-frame" : ""} />
        ))}
      </div>
      <div className="wrap hero-layout">
        <div className="hero-copy">
          <p className="eyebrow">Careers at Quantum Forge Labs</p>
          <h1><span><span>Build the future</span></span> <span><span>of electronics<span className="period">.</span></span></span></h1>
          <p className="hero-deck">Join our team in Enugu, Nigeria, designing and building lighting and connectivity products for everyday life.</p>
          <Link className="action" href="/jobs">
            {count ? "Explore open roles" : "Browse opportunities"} <ArrowUpRight size={21} />
          </Link>
        </div>
        <div className="hero-controls">
          <a href="#openings" className="scroll-link"><ArrowDown size={17} /> <span>Scroll to explore</span></a>
          <div className="gallery" role="group" aria-label="Factory images">
            <span className="sr-only" aria-live="polite">{frames[index].alt}</span>
            <div className="progress" aria-hidden="true">
              0{index + 1}<span><i style={{transform: `translateX(${index * 100}%)`}} /></span>03
            </div>
            <button aria-label="Previous image" onClick={() => move(-1)}><ArrowLeft size={20}/></button>
            <button aria-label="Next image" onClick={() => move(1)}><ArrowRight size={20}/></button>
          </div>
        </div>
      </div>
    </section>
  );
}
