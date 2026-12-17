"use client";

import { useEffect, useRef } from "react";

const traces = [
  "M8 10 H86 L112 36 H186 L204 54 H246",
  "M52 29 H89 L105 45 H182 L201 64 H246",
  "M14 74 H76 L96 54 H166 L186 74 H246",
  "M56 100 H94 L120 74 H155 L165 84 H246",
  "M105 110 H122 L138 94 H246",
];

export function CircuitMark() {
  const mark = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!mark.current || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      entry.target.classList.toggle("energised", entry.isIntersecting);
    }, { threshold: 0.6 });
    observer.observe(mark.current);
    return () => observer.disconnect();
  }, []);

  return (
    <svg className="circuit" viewBox="0 0 620 124" ref={mark} aria-hidden="true" fill="none">
      {["", "translate(620 0) scale(-1 1)"].map(transform => (
        <g key={transform} transform={transform}>
          {traces.map((d, i) => (
            <g key={d}>
              <path d={d} stroke="#555b5f"/>
              <path d={d} pathLength="100" className="pulse" style={{animationDelay: i * 110 + "ms"}}/>
              <circle cx={[8,52,14,56,105][i]} cy={[10,29,74,100,110][i]} r="3" stroke="#ff702b"/>
            </g>
          ))}
        </g>
      ))}
      <image href="/brand/symbol.png" x="264" y="42" width="92" height="64" style={{filter:"invert(1)"}} />
    </svg>
  );
}
