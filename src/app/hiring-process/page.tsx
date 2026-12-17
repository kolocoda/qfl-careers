import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";

export const metadata: Metadata = {
  title: "Hiring process",
  description: "How Quantum Forge Labs reviews applications, uses AI assistance and makes hiring decisions.",
};

const steps = [
  ["Prepare your application", "Have a PDF or DOCX CV of up to 5 MB ready, along with examples of work you’ve done. You can apply without an account. We never ask for a photograph, bank details, national identity numbers or previous salary when you apply."],
  ["How we review your work", "A member of our hiring team compares your experience with the criteria for the role. For open vacancies, AI may help find relevant examples in your CV. We exclude your name, contact details and demographic information from automated scoring. You can choose human-only review on the form without penalty. AI cannot hire or reject you."],
  ["Interviews and practical checks", "If you’re shortlisted, we’ll invite you to a structured interview or ask you to demonstrate a skill relevant to the role. We only contact referees with your permission. A recruiter sends each referee a single-use link that expires."],
];

export default function HiringProcessPage() {
  return (
    <div className="bg-white">
      <PublicHeader active="process" />
      <main id="main-content">
        <div className="page-banner process-banner">
          <div className="wrap">
            <p className="eyebrow">Hiring process</p>
            <h1 className="page-title">How we hire</h1>
            <p>Every hiring decision is made by a person. Here’s what to prepare and what happens after you apply.</p>
          </div>
        </div>
        <div className="wrap process-body">
          <ol>
            {steps.map(([title, copy], i) => (
              <li key={title}>
                <span aria-hidden="true">0{i + 1}</span>
                <div><h2>{title}</h2><p>{copy}</p></div>
              </li>
            ))}
          </ol>
          <aside>
            <img src="/images/hero-smt-factory.jpg" alt="Two engineers examining a circuit board on an assembly line" />
            <h2>Vacancies and proposed roles</h2>
            <p>Open roles have approved funding. The proposed point-of-sale programme is separate. If funding is confirmed, we may invite people who registered interest to review the terms and apply.</p>
            <Link className="text-link" href="/jobs">Explore open roles <ArrowUpRight size={17}/></Link>
          </aside>
        </div>
        <div className="wrap support">
          <h2>Need help with an application?</h2>
          <p>You can request a correction, withdraw, ask for human review or exercise your data protection rights without an account.</p>
          <Link className="text-link" href="/privacy">Privacy &amp; candidate support <ArrowUpRight size={18}/></Link>
        </div>
      </main>
      <PublicFooter/>
    </div>
  );
}
