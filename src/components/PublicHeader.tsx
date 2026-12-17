import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { getCorporateSiteUrl } from "@/lib/env";
import { MobileNav } from "./MobileNav";

export function PublicHeader({ active }: { active?: "home" | "jobs" | "process" | "privacy" }) {
  const corporate = getCorporateSiteUrl();
  const links = (
    <>
      <Link href="/" aria-current={active === "home" ? "page" : undefined}>Careers</Link>
      <Link href="/#work">Our work</Link>
      <Link href="/hiring-process" aria-current={active === "process" ? "page" : undefined}>Hiring process</Link>
      {corporate && <a href={corporate} target="_blank" rel="noopener noreferrer">About QFL <ArrowUpRight size={15} /></a>}
    </>
  );

  return (
    <header className={`site-header ${active === "home" ? "over-photo" : ""}`}>
      <div className="wrap nav-row">
        <Link href="/" aria-label="Quantum Forge Labs careers home" className="site-logo">
          <img src="/brand/lockup.png" width="700" height="123" alt="Quantum Forge Labs" />
        </Link>
        <nav aria-label="Main navigation" className="desktop-nav">{links}</nav>
        <Link className="nav-jobs" href="/jobs" aria-current={active === "jobs" ? "page" : undefined}>
          Open roles <ArrowUpRight size={17} />
        </Link>
        <MobileNav>{links}</MobileNav>
      </div>
    </header>
  );
}
