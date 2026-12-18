import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { getCorporateSiteUrl } from "@/lib/env";

export function PublicFooter() {
  const corporate = getCorporateSiteUrl();
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-links">
          <Link href="/" aria-label="Quantum Forge Labs careers">
            <img src="/brand/stacked.png" alt="Quantum Forge Labs" width="155" height="98" />
          </Link>
          <nav aria-label="Careers">
            <Link href="/jobs">Open roles</Link>
            <Link href="/jobs?type=interest">POS expressions of interest</Link>
            <Link href="/hiring-process">Hiring process</Link>
          </nav>
          <nav aria-label="Company">
            <Link href="/privacy">Privacy &amp; candidate support</Link>
            {corporate && <a href={corporate} target="_blank" rel="noopener noreferrer">About QFL <ArrowUpRight size={16}/></a>}
            <Link href="/pro-admin">Staff workspace <ArrowUpRight size={16}/></Link>
          </nav>
        </div>
        <div className="footer-line">
          <span>© {new Date().getFullYear()} Quantum Forge Labs</span>
          <span>Enugu, Nigeria &nbsp; / &nbsp; All deadlines in West Africa Time (WAT)</span>
        </div>
      </div>
    </footer>
  );
}
