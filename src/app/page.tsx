import Link from "next/link";
import { ArrowRight, ArrowUpRight, MapPin } from "lucide-react";
import { CircuitMark } from "@/components/CircuitMark";
import { CareersHero } from "@/components/CareersHero";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { listPublicPostings } from "@/services/jobs-service";
import { formatWatDate } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { items, counts: { openRoles, interestCampaigns } } =
    await listPublicPostings({ intakeType: "application", limit: 6 });

  return (
    <div className="careers-home">
      <PublicHeader active="home" />
      <main id="main-content">
        <CareersHero count={openRoles} />
        <section className="wrap openings" id="openings">
          <div className="section-heading">
            <h2>Open roles <sup>({String(openRoles).padStart(2, "0")})</sup></h2>
            {openRoles > 0 && <Link href="/jobs" className="text-link">View all roles <ArrowUpRight size={19} /></Link>}
          </div>
          {items.length ? (
            <ul className="role-list">
              {items.map(job => (
                <li key={job.id}>
                  <Link href={`/jobs/${job.slug}`}>
                    <div>
                      <h3>{job.title}</h3>
                      <p>{job.department} <span>/</span> {job.engagement}</p>
                    </div>
                    <span className="role-location"><MapPin size={16}/>{job.workArrangement === "on_site" ? "Enugu, Nigeria · On-site" : job.location}</span>
                    <span className="deadline">{job.closesAt ? `Closes ${formatWatDate(job.closesAt)}` : "Open until filled"}</span>
                    <ArrowUpRight className="role-arrow" strokeWidth={1.6}/>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="empty-careers">There are no open vacancies right now. Check back here for new roles.</p>}
          {interestCampaigns > 0 && (
            <aside className="interest-note">
              <div>
                <h3>Interested in point-of-sale technology?</h3>
                <p>These proposed roles are subject to funding and approval. Register your interest to be considered if hiring opens.</p>
              </div>
              <Link href="/jobs?type=interest" className="text-link">View {interestCampaigns} proposed {interestCampaigns === 1 ? "role" : "roles"} <ArrowRight size={18}/></Link>
            </aside>
          )}
        </section>
        <section id="work" className="work">
          <div className="wrap">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Our work</p>
                <h2>What we build in Enugu</h2>
              </div>
              <CircuitMark />
            </div>
            <div className="work-images">
              <figure>
                <div><img loading="lazy" src="/images/lighting.webp" alt="A technician inspects LED bulbs on a testing line" /></div>
                <figcaption>
                  <h3>LED lighting</h3>
                  <p>Our teams assemble bulbs and panels, check wattage and test light output before products leave the factory.</p>
                </figcaption>
              </figure>
              <figure>
                <div><img loading="lazy" src="/images/placement.webp" alt="Precision placement heads above a circuit board" /></div>
                <figcaption>
                  <h3>Telecom &amp; connectivity</h3>
                  <p>Engineers and technicians build and test routers and Wi-Fi access points, from the first circuit boards to field trials.</p>
                </figcaption>
              </figure>
            </div>
          </div>
        </section>
        <section className="wrap how">
          <div>
            <p className="eyebrow">Hiring process</p>
            <h2>Ready to apply?</h2>
            <p>Bring your CV and a few examples of your work. You can apply without an account, and a member of our hiring team makes every decision.</p>
          </div>
          <Link className="action" href="/hiring-process">How we hire <ArrowUpRight size={20}/></Link>
        </section>
      </main>
      <PublicFooter/>
    </div>
  );
}
