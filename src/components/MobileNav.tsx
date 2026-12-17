"use client";

import { Menu, X } from "lucide-react";
import { useRef, useState } from "react";

export function MobileNav({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <div className="mobile-nav" onBlur={e => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }} onKeyDown={e => {
      if (e.key === "Escape") { setOpen(false); button.current?.focus(); }
    }}>
      <button type="button" ref={button} aria-label={open ? "Close menu" : "Open menu"}
        aria-controls="mobile-links" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <X /> : <Menu />}
      </button>
      <nav hidden={!open} id="mobile-links" aria-label="Mobile navigation" onClick={() => setOpen(false)}>
        {children}
      </nav>
    </div>
  );
}
