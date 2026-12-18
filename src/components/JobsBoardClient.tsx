"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, ArrowUpRight, Search, X } from "lucide-react";
import type { listPublicPostings } from "@/services/jobs-service";
import { formatWatDate } from "@/lib/env";
import { ShareRoleButtons } from "./ShareRoleButtons";

type BoardProps = {
  initialData: Awaited<ReturnType<typeof listPublicPostings>>;
  initialType: "application" | "interest";
  appOrigin: string;
  offset: number;
  pageSize: number;
};

export function JobsBoardClient({ initialData: data, initialType, appOrigin, offset, pageSize }: BoardProps) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState(params.get("q") ?? "");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const interest = initialType === "interest";
  const { counts, facets } = data;
  const filters = [
    ["department", "departments", facets.departments],
    ["productLine", "product lines", facets.productLines],
    ["engagement", "engagements", facets.engagements],
    ["workArrangement", "work arrangements", facets.workArrangements],
  ] as const;
  const active = search || filters.some(([key]) => params.has(key));
  const base = interest ? "/jobs?type=interest" : "/jobs";

  function url(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (key !== "offset") next.delete("offset");
    if (search.trim()) next.set("q", search.trim());
    else next.delete("q");
    if (value) next.set(key, value);
    else next.delete(key);
    return next.size ? `/jobs?${next}` : "/jobs";
  }

  function navigate(to: string) {
    clearTimeout(timer.current);
    startTransition(() => router.replace(to, { scroll: false }));
  }

  useEffect(() => {
    setSearch(params.get("q") ?? "");
    return () => clearTimeout(timer.current);
  }, [params]);

  function updateSearch(value: string) {
    setSearch(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => navigate(url("q", value.trim())), 260);
  }

  const returnTo = params.size ? `?returnTo=${encodeURIComponent("/jobs?" + params)}` : "";

  return (
    <div className="wrap board">
      <nav className="board-tabs" aria-label="Opportunity type">
        <Link href="/jobs" scroll={false} aria-current={!interest ? "page" : undefined}>Open roles <span>{counts.openRoles}</span></Link>
        <Link href="/jobs?type=interest" scroll={false} aria-current={interest ? "page" : undefined}>POS interest <span>{counts.interestCampaigns}</span></Link>
      </nav>
      {interest && <p className="proposed">These proposed point-of-sale roles depend on funding, timing and final approval. Register your interest to be considered for an invitation if recruitment opens.</p>}
      <div className="job-filters">
        <label>
          <Search size={18} aria-hidden="true"/>
          <input type="search" aria-label="Search roles" placeholder="Search roles or teams" value={search} onChange={e => updateSearch(e.target.value)} />
        </label>
        {filters.map(([key, label, values]) => (values.length > 1 || params.has(key)) && (
          <select key={key} aria-label={label} value={params.get(key) ?? ""} onChange={e => navigate(url(key, e.target.value))}>
            <option value="">All {label}</option>
            {values.map(value => <option value={value} key={value}>{value.replaceAll("_", " ")}</option>)}
          </select>
        ))}
      </div>
      <div className="result-info">
        <span role="status">{pending ? "Updating…" : `${data.total} ${interest ? "proposed POS" : "listed"} ${data.total === 1 ? "role" : "roles"}`}</span>
        {active && <button type="button" onClick={() => { setSearch(""); navigate(base); }}><X size={15}/> Reset filters</button>}
      </div>
      <div aria-busy={pending} className="board-results">
        {!data.items.length && <p className="empty-careers">
          {active ? "No matching roles. Try a different search or reset the filters." : "There are no listings in this category right now."}
        </p>}
        {data.items.map(job => {
          const href = `/jobs/${job.slug}`;
          return (
            <article key={job.id}>
              <div>
                <p className="job-kicker">{job.department} &nbsp; / &nbsp; {job.productLine}</p>
                <h2><Link href={href + returnTo}>{job.title}</Link></h2>
                <p>{job.salaryProvisional && "Provisional range · "}{job.compensationSummary}</p>
                <p className="job-meta">{job.location} · {job.engagement} · {job.workPattern}</p>
                <p className="job-meta">
                  {job.publishedAt && <span>Posted {formatWatDate(job.publishedAt)}</span>}
                  {job.closesAt && <span>Closes {formatWatDate(job.closesAt)} (WAT)</span>}
                </p>
              </div>
              <div className="board-actions">
                <Link className="text-link" href={href + returnTo}>{job.status === "paused" ? "Intake paused" : interest ? "Register interest" : "View & apply"} <ArrowUpRight size={19}/></Link>
                <ShareRoleButtons url={appOrigin + href} title={job.title}/>
              </div>
            </article>
          );
        })}
      </div>
      <nav aria-label="Results pages" className="flex gap-6">
        {offset > 0 && <Link className="text-link" href={url("offset", String(Math.max(offset-pageSize, 0)))}><ArrowLeft size={17}/> Previous page</Link>}
        {data.nextOffset !== null && <Link className="text-link" href={url("offset", String(data.nextOffset))}>Next page <ArrowRight size={17}/></Link>}
      </nav>
    </div>
  );
}
