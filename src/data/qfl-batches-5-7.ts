import type { RawCatalogueProfile } from "./qfl-batches-1-4";

const DEFAULT_LOC = "On-site at QFL's Enugu office and factory";
const STD_RELOC =
  "The role is on-site in Enugu. Candidates relocating arrange their own move and accommodation unless QFL separately confirms relocation support in writing for a designated key hire.";

function mkProfile(input: {
  id: string;
  batch: number;
  batchLabel: string;
  pages: string;
  classification?: RawCatalogueProfile["classification"];
  title: string;
  department: string;
  productLine: string;
  reportsTo: string;
  engagement?: string;
  workPattern?: string;
  overview: string;
  responsibilities: { section: string; items: string[] }[];
  decisionAuthority: string;
  required: string[];
  preferred: string[];
  evidence: string;
  measures: [string, string][];
  min: number;
  max: number;
  bonus?: number | null;
  provisional?: boolean;
  vendorTerms?: string;
  pdfStatusTag?: string;
}): RawCatalogueProfile {
  const compText = input.vendorTerms
    ? `₦${input.min.toLocaleString("en-US")} to ₦${input.max.toLocaleString("en-US")} gross per month per assigned guard (indicative guard pay). Provider's itemised service fee quoted separately.`
    : `₦${input.min.toLocaleString("en-US")} to ₦${input.max.toLocaleString("en-US")} gross per month. Negotiable based on relevant experience.`;

  return {
    sourceId: input.id,
    batch: input.batch,
    batchLabel: input.batchLabel,
    sourcePages: input.pages,
    sourceRevision: "2026-12-15",
    classification: input.classification || "employment",
    title: input.title,
    department: input.department,
    productLine: input.productLine,
    location: DEFAULT_LOC,
    workPattern: input.workPattern || "Enugu-based, in person",
    workArrangement: "on_site",
    reportsTo: input.reportsTo,
    engagement: input.engagement || "Direct employment",
    legacyApplyNote:
      input.classification === "contracted_service"
        ? "Vendor proposals routed via procurement channel only; excluded from individual recruitment."
        : "Legacy PDF instruction directed CV submission to hello@wicrypt.com (replaced by QFL Careers portal).",
    pdfStatusTag: input.pdfStatusTag,
    structuredJd: {
      overview: input.overview,
      responsibilities: input.responsibilities,
      decisionAuthority: input.decisionAuthority,
      requiredQualifications: input.required,
      preferredExperience: input.preferred,
      evidencePrompt: input.evidence,
      performanceMeasures: input.measures.map(([metric, description]) => ({ metric, description })),
      compensationText: compText,
      salaryMin: input.min,
      salaryMax: input.max,
      salaryCurrency: "NGN",
      salaryPeriod: "monthly",
      salaryBasis: "gross",
      salaryNegotiable: true,
      salaryProvisional: Boolean(input.provisional),
      bonusTargetPercent: input.bonus ?? null,
      profitSharingEligible: false,
      commissionEligible: false,
      relocationPolicy: input.vendorTerms ? "On-site service delivery at QFL's Enugu facility across four planned guard posts." : STD_RELOC,
      expatriateTerms: null,
      vendorSubmissionTerms: input.vendorTerms || null,
    },
  };
}

export const BATCHES_5_TO_7: RawCatalogueProfile[] = [
  // ================= BATCH 05 · Customer experience and corporate services =================
  mkProfile({
    id: "QFL-041", batch: 5, batchLabel: "Customer experience and corporate services", pages: "169-172",
    title: "Trade Marketing & Channel Activation Officer", department: "Sales, Marketing & Customer Service", productLine: "Shared Operations",
    reportsTo: "Marketing & Brand Manager", workPattern: "Enugu base with customer or field travel",
    overview: "Run dealer activations and product demonstrations that turn attendance into qualified sales leads.",
    responsibilities: [
      { section: "Activation planning and lead accountability", items: ["Prepare dealer events, approved displays and demonstration materials.", "Capture contact permission, track demo samples and hand qualified leads to account owners."] },
    ],
    decisionAuthority: "Use approved campaigns. No hidden dealer rebates.",
    required: ["Experience in field activation, events or retail promotions.", "Ability to reconcile event kits, keep reliable lead records and travel for field activity."],
    preferred: ["Electrical or consumer product demonstrations and dealer events."],
    evidence: "Describe an activation and show how you measured coverage, qualified leads and subsequent sales follow-up.",
    measures: [["Store reach", "Approved outlets and audiences reached."], ["Conversion", "Qualified leads routed to sales outcomes."], ["Sample accountability", "Issued, returned and missing items reconciled."]],
    min: 750000, max: 950000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-042", batch: 5, batchLabel: "Customer experience and corporate services", pages: "173-176",
    title: "Customer Experience & After-Sales Manager", department: "Sales, Marketing & Customer Service", productLine: "Shared Operations",
    reportsTo: "Head of Sales & Commercial, Nigeria",
    overview: "Build an after-sales service that handles customer issues, warranty cases and product returns consistently.",
    responsibilities: [
      { section: "Triage, returns and warranty governance", items: ["Lead support and field service staff with clear ticket categories, priorities and escalation paths.", "Reconcile returned devices with serial, ticket and stock records; route recurring product defects to Quality and Engineering."] },
    ],
    decisionAuthority: "Authorise standard service. Head of Finance approves exceptional credits.",
    required: ["Experience leading customer service, warranty or technical after-sales teams.", "Ability to triage defects, reconcile physical returns and improve response times."],
    preferred: ["Electronics field service, spare-parts or authorised repair networks."],
    evidence: "Explain how you handled a recurring complaint that crossed customer service, returned stock and product quality.",
    measures: [["Responsiveness", "Response times and cases ageing by priority."], ["Service effectiveness", "Resolution and reopen rate."], ["Traceability", "Documented returns and disposition."]],
    min: 1050000, max: 1350000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-043", batch: 5, batchLabel: "Customer experience and corporate services", pages: "177-180",
    title: "Field Service Engineer", department: "Sales, Marketing & Customer Service", productLine: "Telecom Equipment",
    reportsTo: "Customer Experience & After-Sales Manager", workPattern: "Enugu base with customer or field travel", pdfStatusTag: "future_recruitment",
    overview: "Install and troubleshoot devices at customer sites and leave a verifiable handover.",
    responsibilities: [
      { section: "Installation, diagnosis and sign-off", items: ["Install and configure approved devices on site, verify behaviour with documented checks and obtain written customer sign-off.", "Record reproducible fault evidence and reconcile replaced serials with Stores."] },
    ],
    decisionAuthority: "Use approved methods. Never alter a live build informally.",
    required: ["Practical electronics, networking or field engineering experience.", "Ability to diagnose on site, distinguish hardware vs configuration faults and travel to customer sites."],
    preferred: ["Telecom CPE, managed Wi-Fi or terminal deployment."],
    evidence: "Describe an installation or field fault that required escalation and the records you left for the next engineer.",
    measures: [["First-visit effectiveness", "Issues resolved without repeat attendance."], ["Quality of records", "Traceable installation and swap evidence."], ["Acceptance", "Complete customer handovers."]],
    min: 675000, max: 825000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-044", batch: 5, batchLabel: "Customer experience and corporate services", pages: "181-184",
    title: "Customer Service Agent", department: "Sales, Marketing & Customer Service", productLine: "Shared Operations",
    reportsTo: "Customer Experience & After-Sales Manager",
    overview: "Give customers clear first-line support and keep every complaint assigned and traceable.",
    responsibilities: [
      { section: "Logging, triage and escalation", items: ["Log customer queries, product model, serial/purchase evidence and symptoms in ticketing system.", "Escalate technical or safety complaints immediately while preserving original evidence."] },
    ],
    decisionAuthority: "No unsupported diagnosis or refund promise.",
    required: ["Clear written and spoken communication and reliable data entry.", "Ability to follow troubleshooting scripts and judge when to escalate beyond a script."],
    preferred: ["Supporting electronics, connectivity or warranty claims."],
    evidence: "Explain what you would record and whom you would notify if a customer reports a device overheating.",
    measures: [["Response time", "Cases acknowledged and assigned on time."], ["Accuracy", "Case details sufficient for next team."], ["Resolution discipline", "Verified closure and reopen rate."]],
    min: 400000, max: 500000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-045", batch: 5, batchLabel: "Customer experience and corporate services", pages: "185-188",
    title: "Senior Accountant / Financial Controller", department: "Finance & Corporate Services", productLine: "Corporate Services",
    reportsTo: "Head of Finance",
    overview: "Lead the month-end close and keep factory inventory, accounts and cash records reconciled.",
    responsibilities: [
      { section: "Financial close and costing control", items: ["Own ledgers, close calendar, supporting schedules and reconciliations for bank, payables, receivables and WIP.", "Trace supplier, freight and landed charges to product costs while preserving independent approvals."] },
    ],
    decisionAuthority: "Reject unsupported entries. No self-approved journals.",
    required: ["Strong accounting, financial reporting and manufacturing/inventory ledger reconciliation experience.", "Recognised accounting qualification or equivalent controllership record."],
    preferred: ["ERP implementation, inventory costing or multicurrency reporting."],
    evidence: "Describe a stock, supplier or revenue reconciliation that changed a management result and how you resolved it.",
    measures: [["Close timeliness", "Days to close and key schedules."], ["Reconciliation quality", "Unmatched balances by age."], ["Posting accuracy", "Unsupported entries intercepted."]],
    min: 1250000, max: 1550000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-046", batch: 5, batchLabel: "Customer experience and corporate services", pages: "189-192",
    title: "Accounts Payable Officer", department: "Finance & Corporate Services", productLine: "Corporate Services",
    reportsTo: "Senior Accountant / Financial Controller",
    overview: "Prepare accurate supplier payments supported by matching orders, receipts and invoices.",
    responsibilities: [
      { section: "Invoice three-way match and payment batches", items: ["Match invoices to POs, receipt records and commercial terms; catch duplicates and credit notes.", "Prepare payment proposals and ageing reports and escalate new vendor bank details for independent verification."] },
    ],
    decisionAuthority: "Prepare payment only. Independent authorisation required.",
    required: ["Accounts payable or finance operations experience with strong numeracy.", "Ability to match supporting documents, detect duplicates and maintain confidentiality."],
    preferred: ["Manufacturing payables, goods receipts or multicurrency supplier invoices."],
    evidence: "Describe an invoice mismatch or supplier-detail change and the checks you completed before payment review.",
    measures: [["Match quality", "Invoices with complete order and receipt evidence."], ["Duplicate prevention", "Altered or duplicate records intercepted."], ["Payment accuracy", "Correct amount and supplier."]],
    min: 525000, max: 675000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-047", batch: 5, batchLabel: "Customer experience and corporate services", pages: "193-196",
    title: "HR & People Operations Manager", department: "Finance & Corporate Services", productLine: "Corporate Services",
    reportsTo: "Head of Finance",
    overview: "Build the Enugu factory workforce and keep recruitment, training and employment records reliable.",
    responsibilities: [
      { section: "Workforce planning, selection and qualification", items: ["Translate staffing plans into requisitions and run structured interviews and practical assessments.", "Coordinate induction, station qualification, competency records and payroll inputs with Finance."] },
    ],
    decisionAuthority: "Block unqualified assignment. Pay changes need approval.",
    required: ["HR management experience covering recruitment, workforce planning and employee relations.", "Evidence of running structured selection, factory readiness checks and confidential records."],
    preferred: ["Manufacturing HR, trade recruiting or professional HR qualification."],
    evidence: "Describe a role you filled using a structured practical assessment and how you verified readiness for work.",
    measures: [["Recruitment progress", "Approved vacancies, selection quality and time to fill."], ["Skills readiness", "Authorised coverage and training expiry."], ["People operations", "Payroll inputs reviewed with documented decisions."]],
    min: 1100000, max: 1400000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-048", batch: 5, batchLabel: "Customer experience and corporate services", pages: "197-200",
    title: "HR & Administration Officer", department: "Finance & Corporate Services", productLine: "Corporate Services",
    reportsTo: "HR & People Operations Manager",
    overview: "Keep workforce, attendance and onboarding records accurate for the Enugu office and factory.",
    responsibilities: [
      { section: "Staff records, attendance and payroll inputs", items: ["Maintain confidential personnel files, joining documents and onboarding records.", "Reconcile time and attendance against signed rosters and prepare verified payroll inputs."] },
    ],
    decisionAuthority: "Prepare staff changes. No unauthorised payroll edits.",
    required: ["Administrative or HR support experience with strong attention to detail.", "Ability to reconcile attendance spreadsheets, maintain an audit trail and handle records discreetly."],
    preferred: ["Factory rosters, timekeeping systems or training administration."],
    evidence: "Describe how you would prepare payroll inputs if a roster and attendance record disagreed.",
    measures: [["Record quality", "Personnel and attendance records complete."], ["Onboarding", "Induction and training evidence on file."], ["Discrepancy closure", "Payroll variances escalated pre-processing."]],
    min: 700000, max: 900000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-049", batch: 5, batchLabel: "Customer experience and corporate services", pages: "201-204",
    title: "IT, Cybersecurity & ERP Manager", department: "Finance & Corporate Services", productLine: "Corporate Services",
    reportsTo: "Head of Finance",
    overview: "Keep factory systems available and protect access to operational and financial records.",
    responsibilities: [
      { section: "ERP governance, backups and defensive operations", items: ["Own ERP service, role-based access approvals and timely revocation of obsolete privileges.", "Run tested backup restorations covering operations and audit trails; triage security and continuity incidents."] },
    ],
    decisionAuthority: "Manage approved access. No self-approved privilege increase.",
    required: ["IT leadership covering ERP, access governance and service continuity.", "Evidence of tested backup restorations, identity controls and manufacturing/finance segregation."],
    preferred: ["Manufacturing ERP, factory networks or security operations."],
    evidence: "Describe an ERP outage or failed restore and the evidence showing that normal operations resumed successfully.",
    measures: [["Continuity", "Restore-test success and critical downtime."], ["Access control", "Timely revocations and resolved exceptions."], ["Support quality", "Factory-impacting incidents and repeat causes."]],
    min: 1350000, max: 1650000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-050", batch: 5, batchLabel: "Customer experience and corporate services", pages: "205-208",
    title: "IT Support Officer", department: "Finance & Corporate Services", productLine: "Corporate Services",
    reportsTo: "IT, Cybersecurity & ERP Manager", pdfStatusTag: "future_recruitment",
    overview: "Provide reliable on-site support for office and factory technology, including labels and scanners.",
    responsibilities: [
      { section: "On-site support and validation handover", items: ["Triage and resolve workstation, scanner, label printer and connectivity issues.", "Validate repaired equipment with requesting team, maintain asset registers and escalate elevated access requests."] },
    ],
    decisionAuthority: "Use authorised tools and permissions only.",
    required: ["Hands-on desktop, printer and network troubleshooting skills.", "Ability to manage tickets, document changes and work within user permission boundaries."],
    preferred: ["Label printers, handheld scanners or factory workstations."],
    evidence: "Describe how you would return a repaired label printer to production without creating incorrect labels or losing its record.",
    measures: [["Service performance", "Ticket age and first-fix rate."], ["Operational accuracy", "Repairs validated with user."], ["Asset records", "Equipment reconciled."]],
    min: 475000, max: 625000, bonus: 8,
  }),

  // ================= BATCH 06 · Legal, security and POS commercial and product =================
  mkProfile({
    id: "QFL-051", batch: 6, batchLabel: "Legal, security and POS commercial and product", pages: "209-212",
    title: "Legal & Corporate Compliance Manager", department: "Finance & Corporate Services", productLine: "Corporate Services",
    reportsTo: "Head of Finance", pdfStatusTag: "future_recruitment",
    overview: "Support contracts, corporate compliance and regulatory evidence for manufacturing and product sales.",
    responsibilities: [
      { section: "Commercial contracts and compliance register", items: ["Review procurement, import, distribution and customer agreements against approval limits and compliance needs.", "Maintain dated register of regulatory, privacy and corporate obligations and advise on product claims."] },
    ],
    decisionAuthority: "Advise and block unverified claims. Sign only under mandate.",
    required: ["Qualified legal practitioner with Nigerian commercial and corporate law experience.", "Experience drafting commercial agreements and translating privacy/regulatory obligations into controls."],
    preferred: ["Electronics, telecom, payment terminals or manufacturing compliance."],
    evidence: "Explain how you would review a proposed agreement for an imported device marketed under QFL's brand.",
    measures: [["Review quality", "Material issues resolved before commitment."], ["Compliance evidence", "Obligations and expiries tracked."], ["Business response", "Review turnaround."]],
    min: 1350000, max: 1650000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-052", batch: 6, batchLabel: "Legal, security and POS commercial and product", pages: "213-216",
    title: "Security Operations Manager", department: "Site Security", productLine: "Site Security",
    reportsTo: "Chief Security Officer",
    overview: "Manage site security coverage, contractor performance and operational incident handovers.",
    responsibilities: [
      { section: "Shift coverage and incident handover", items: ["Build rosters, verify post coverage and competent relief, and audit contractor attendance and conduct.", "Coordinate initial incident response with HSE and Operations while protecting evidence custody."] },
    ],
    decisionAuthority: "Escalate serious events. No unsanctioned investigation.",
    required: ["Experience running multi-shift industrial or corporate security operations.", "Track record managing contracted guarding, rosters and professional incident escalation."],
    preferred: ["Factory, warehouse or logistics security."],
    evidence: "Describe how you ensured continuity when a scheduled guard or supervisor became unavailable.",
    measures: [["Coverage", "Staffed posts and competent relief."], ["Response", "Timely escalation and complete records."], ["Contractor performance", "Verified service and corrective actions."]],
    min: 1150000, max: 1450000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-053", batch: 6, batchLabel: "Legal, security and POS commercial and product", pages: "217-220",
    title: "Security Investigations & Intelligence Officer", department: "Site Security", productLine: "Site Security",
    reportsTo: "Chief Security Officer", pdfStatusTag: "future_recruitment",
    overview: "Establish facts on reported incidents and preserve a reliable record for authorised decision-makers.",
    responsibilities: [
      { section: "Impartial case preparation and interviews", items: ["Collect authorised evidence with provenance, build impartial chronologies and conduct documented interviews.", "Distinguish corroborated findings from allegations and protect confidentiality."] },
    ],
    decisionAuthority: "Declare conflicts. No disciplinary decision on own review.",
    required: ["Experience investigating workplace, operational or loss incidents.", "Training/experience in structured interviewing, evidence handling and impartial written summaries."],
    preferred: ["Industrial security, compliance or internal audit investigations."],
    evidence: "Describe how you dealt with conflicting accounts and explained what the evidence could support.",
    measures: [["Case ageing", "Timeliness with unresolved issues visible."], ["Evidence completeness", "Traceable authorised sources."], ["Close-out", "Factually supported findings."]],
    min: 750000, max: 950000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-054", batch: 6, batchLabel: "Legal, security and POS commercial and product", pages: "221-224",
    title: "Shift Security Supervisor", department: "Site Security", productLine: "Site Security",
    reportsTo: "Security Operations Manager", workPattern: "Assigned site shifts",
    overview: "Keep the assigned security shift staffed, briefed and able to hand over incidents accurately.",
    responsibilities: [
      { section: "Shift briefing, escalation and handover", items: ["Brief officers and guards, verify coverage and check visitor/movement/incident logs for omissions.", "Escalate emergencies immediately and deliver complete signed shift handovers."] },
    ],
    decisionAuthority: "Apply approved site policy. Escalate emergencies immediately.",
    required: ["Frontline security supervision experience and clear record keeping.", "Ability to handle incidents calmly, lead disciplined handovers and work on-site shifts."],
    preferred: ["Supervision in a factory or busy warehouse environment."],
    evidence: "Explain how you would respond to a missing incident entry when a shift is about to end.",
    measures: [["Rostering", "Attendance and relief during exceptions."], ["Record quality", "Complete time-stamped handovers."], ["Escalation", "Prompt emergency referral."]],
    min: 270000, max: 330000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-055", batch: 6, batchLabel: "Legal, security and POS commercial and product", pages: "225-228",
    title: "CCTV / Control Room Officer", department: "Site Security", productLine: "Site Security",
    reportsTo: "Security Operations Manager", workPattern: "Assigned site shifts",
    overview: "Monitor authorised site systems and create accurate, time-stamped records of events.",
    responsibilities: [
      { section: "Monitoring and evidence handling", items: ["Monitor screens and alarms, maintain time-stamped logs and alert supervisors promptly.", "Keep recordings strictly within authorised evidence channels and escalate equipment outages."] },
    ],
    decisionAuthority: "No unauthorised export or disclosure of recordings.",
    required: ["Practical control-room, dispatch or incident logging experience.", "Careful observation, exact time-stamping, confidentiality and availability for shifts."],
    preferred: ["CCTV and access-event log systems."],
    evidence: "Explain how you would handle two simultaneous alerts and a request for footage from someone without authorisation.",
    measures: [["Log accuracy", "Time, location and response records match."], ["Response", "Timely notification and follow-up."], ["Information governance", "Recording disclosure kept within scope."]],
    min: 360000, max: 440000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-056", batch: 6, batchLabel: "Legal, security and POS commercial and product", pages: "229-232",
    title: "Access Control & Security Administration Officer", department: "Site Security", productLine: "Site Security",
    reportsTo: "Security Operations Manager", workPattern: "Assigned site shifts",
    overview: "Maintain accurate visitor, contractor and access records for the factory.",
    responsibilities: [
      { section: "Visitor passes and movement controls", items: ["Verify visitor appointments, host authorisation and issue/reconcile passes and keys.", "Pause undocumented access or goods movements and reconcile dispatch references with Warehouse Manager."] },
    ],
    decisionAuthority: "Pause undocumented access or goods movement.",
    required: ["Experience in reception, access administration or site operations with attention to detail.", "Clear written records, professional communication and shift availability."],
    preferred: ["Digital visitor systems, vehicle logs or pass registers."],
    evidence: "Describe how you would handle an unannounced contractor with an urgent job and no available sponsor.",
    measures: [["Control completeness", "Correct pass and visitor records by shift."], ["Exceptions", "Missing passes and breaches logged."], ["Follow-up", "Revocations closed with evidence."]],
    min: 270000, max: 330000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-057", batch: 6, batchLabel: "Legal, security and POS commercial and product", pages: "233-236",
    classification: "contracted_service", title: "Security Guard Services", department: "Site Security", productLine: "Site Security",
    reportsTo: "Shift Security Supervisor (On-site supervision)", engagement: "Contracted service", workPattern: "Assigned site shifts",
    overview: "Provide contracted site guarding across four planned guard posts under QFL's shift supervision and the provider's employment, supervision, payroll, roster and relief arrangements.",
    responsibilities: [
      { section: "Guard service scope and vendor governance", items: ["Supply screened, trained guards and competent relief for four planned posts.", "Provide attendance records, pre-deployment briefing confirmation and incident handovers without disclosing client evidence."] },
    ],
    decisionAuthority: "Follow site policy. Do not authorise exceptions.",
    required: ["Evidence of authorisation to provide guarding services, documented vetting and worker pay practices.", "Capacity to deliver approved shift work, supervision and roster continuity at the Enugu site."],
    preferred: ["Industrial guarding experience and documented pre-deployment training."],
    evidence: "Explain how your company replaces an unavailable guard while protecting coverage, training and shift records.",
    measures: [["Post coverage", "Confirmed staffing and relief for agreed posts."], ["Incident reporting", "Prompt reports and escalation."], ["Contract delivery", "Verified training and corrected service failures."]],
    min: 135000, max: 165000, bonus: null,
    vendorTerms: "Contracted procurement enquiry only (not individual employment). Submit company profile, evidence of authorisation, references, roster and relief plan, and itemised quotation via QFL's approved procurement channel.",
  }),
  mkProfile({
    id: "QFL-058", batch: 6, batchLabel: "Legal, security and POS commercial and product", pages: "237-240",
    classification: "pos_interest", title: "POS Business Unit Sales Lead", department: "Point-of-Sale Terminals", productLine: "Point of Sale (POS)",
    reportsTo: "Head of Sales & Commercial, Nigeria", engagement: "Proposed direct role", workPattern: "Enugu base with customer or field travel",
    overview: "Build QFL's terminal sales pipeline with banks, acquirers and agent networks. Proposed role subject to confirmation of a funded opening and package.",
    responsibilities: [
      { section: "Acquirer strategy and partner pilots", items: ["Qualify bank, payment partner and agent-network opportunities by terminal class, rollout capacity and settlement needs.", "Set pilot volumes, acceptance criteria and track paid cohorts aligned with partner assurance evidence."] },
    ],
    decisionAuthority: "Own POS quota. No implied certification or uptime claims.",
    required: ["Experience selling POS devices, payment services or hardware to financial institutions.", "Ability to negotiate tenders, pilot terms and multi-site rollouts respecting partner sign-off boundaries."],
    preferred: ["Familiarity with Nigerian acquiring, agent-network economics or merchant operations."],
    evidence: "Describe a bank, acquirer or merchant-network project where a pilot became a sustained order and how collections were confirmed.",
    measures: [["Pilot conversion", "Approved trials becoming accepted paid cohorts."], ["Contract quality", "Documented terms and configurations."], ["Cash", "Cleared receipts and repeat forecasts."]],
    min: 2700000, max: 3300000, provisional: true,
  }),
  mkProfile({
    id: "QFL-059", batch: 6, batchLabel: "Legal, security and POS commercial and product", pages: "241-244",
    classification: "pos_interest", title: "POS Product Manager", department: "Point-of-Sale Terminals", productLine: "Point of Sale (POS)",
    reportsTo: "Head of Product & Engineering", engagement: "Proposed direct role",
    overview: "Define terminal products and partner integrations across Lite, Pro and Max models from discovery and pilots through controlled rollout. Proposed role subject to funding.",
    responsibilities: [
      { section: "Terminal roadmap and partner readiness", items: ["Own product specification across Lite, Pro and Max terminal models translating bank, acquirer and merchant needs.", "Separate internal product readiness from partner live-use approval and align builds with Engineering and Assurance."] },
    ],
    decisionAuthority: "Approve internal readiness after assurance. Partner authorises live use.",
    required: ["Product management experience with payments, terminals or regulated integrations.", "Ability to convert partner requirements into traceable tests and configuration decisions."],
    preferred: ["Payment terminal fleets, Android POS or Linux terminal integrations."],
    evidence: "Present a terminal selection or payments roadmap decision and show how partner requirements were traced to approved models.",
    measures: [["Gate completion", "Documented model, build and partner requirements."], ["Pilot quality", "Technical and service acceptance criteria verified."], ["Change control", "Unresolved configuration impacts."]],
    min: 1800000, max: 2200000, provisional: true,
  }),
  mkProfile({
    id: "QFL-060", batch: 6, batchLabel: "Legal, security and POS commercial and product", pages: "245-248",
    classification: "pos_interest", title: "Payment Applications Engineer", department: "Point-of-Sale Terminals", productLine: "Point of Sale (POS)",
    reportsTo: "POS Product Manager", engagement: "Proposed direct role",
    overview: "Develop and verify payment applications for approved terminal models and partner test environments. Proposed role subject to funding.",
    responsibilities: [
      { section: "Payment app development and safe failure", items: ["Build payment flows with Linux/Android terminal SDKs and test authorisations, declines, reversals and recovery.", "Deliver versioned build metadata and rollback evidence to POS Assurance without using production secrets."] },
    ],
    decisionAuthority: "No access to live secrets through ordinary development tools.",
    required: ["Practical Linux or Android application development using terminal SDKs or device APIs.", "Understanding of payment flows, safe failure handling, automated testing and version control."],
    preferred: ["Bank or acquirer integration testing across Linux and Android."],
    evidence: "Describe a payment-flow failure you reproduced and how you validated the recovery and release controls.",
    measures: [["Regression quality", "Coverage for transaction and recovery behaviours."], ["Release defects", "Escaped issues by build/partner cycle."], ["Exception closure", "Unresolved certification issues."]],
    min: 1100000, max: 1400000, provisional: true,
  }),

  // ================= BATCH 07 · POS fleet, assurance, deployment and production =================
  mkProfile({
    id: "QFL-061", batch: 7, batchLabel: "POS fleet, assurance, deployment and production", pages: "249-252",
    classification: "pos_interest", title: "Terminal Fleet Platform Engineer", department: "Point-of-Sale Terminals", productLine: "Point of Sale (POS)",
    reportsTo: "POS Product Manager", engagement: "Proposed direct role",
    overview: "Build and operate platform services that keep terminal identity, configuration and staged deployments accountable. Proposed role subject to funding.",
    responsibilities: [
      { section: "Terminal identity and fleet reconciliation", items: ["Maintain terminal enrolment, tenant separation and event logs distinguishing device connectivity from payment readiness.", "Roll out updates in staged cohorts with rollback criteria and reconcile swaps and stale devices."] },
    ],
    decisionAuthority: "Execute authorised actions. No independent live payment approval.",
    required: ["Backend or device-management engineering with distributed systems.", "Evidence of access control, device identity, staged rollouts, monitoring and incident recovery."],
    preferred: ["POS fleets, field devices or secure software update systems."],
    evidence: "Describe an offline device or failed update you managed, how state remained consistent and how you verified recovery.",
    measures: [["Enrolment quality", "Correct serial, customer and tenant bindings."], ["Update reliability", "Success and recovery rates for deployments."], ["Record hygiene", "Stale devices reconciled within window."]],
    min: 1350000, max: 1650000, provisional: true,
  }),
  mkProfile({
    id: "QFL-062", batch: 7, batchLabel: "POS fleet, assurance, deployment and production", pages: "253-256",
    classification: "pos_interest", title: "POS Certification & Partner Assurance Lead", department: "Point-of-Sale Terminals", productLine: "Point of Sale (POS)",
    reportsTo: "Quality Manager", engagement: "Proposed direct role",
    overview: "Verify the documentary and technical coverage that POS partners need before a terminal enters live use. Proposed role subject to funding.",
    responsibilities: [
      { section: "Evidence mapping and assurance decisions", items: ["Map terminal models, hardware revisions, OS and payment apps to certification and partner evidence.", "Track scope and expiry, coordinate re-assessments and block unsupported variants."] },
    ],
    decisionAuthority: "Block unsupported variants. Never assume certificate transfer.",
    required: ["Experience in payment terminal certification, product assurance or acquirer integration controls.", "Ability to interpret model listings, approval scope and version-specific certificates."],
    preferred: ["Working knowledge of EMV or PCI programmes and hardware-change assurance."],
    evidence: "Describe detecting an approval scope gap and what evidence was needed to clear it.",
    measures: [["Coverage", "Approved models matched to partner scope."], ["Expiry", "Renewal deadlines visible and owned."], ["Exceptions", "Unsupported variants contained."]],
    min: 1600000, max: 2000000, provisional: true,
  }),
  mkProfile({
    id: "QFL-063", batch: 7, batchLabel: "POS fleet, assurance, deployment and production", pages: "257-260",
    classification: "pos_interest", title: "POS Deployment & Service Lead", department: "Point-of-Sale Terminals", productLine: "Point of Sale (POS)",
    reportsTo: "Customer Experience & After-Sales Manager", engagement: "Proposed direct role", workPattern: "Enugu base with customer or field travel",
    overview: "Coordinate POS pilots, installations and swaps with accurate records by terminal and merchant. Proposed role subject to funding.",
    responsibilities: [
      { section: "Rollout coordination and swap reconciliation", items: ["Plan rollouts with partner sites, Service, Stores and fleet team; verify rollout approval and serial assignment.", "Keep signed merchant acceptance and reconcile swaps across asset, inventory and partner records."] },
    ],
    decisionAuthority: "Stop deployment if assignment or partner permission is missing.",
    required: ["Experience coordinating installations, field service or multi-site device rollouts.", "Ability to reconcile serials, site records and written acceptance with field travel from Enugu."],
    preferred: ["POS field services, merchant training or bank deployment programmes."],
    evidence: "Describe a merchant deployment or terminal swap and show how you reconciled serials, acceptance and support records.",
    measures: [["Activation accuracy", "Correct terminal and merchant assignments."], ["Swap turnaround", "Time to reconcile replacements."], ["Acceptance", "Signed deployment evidence."]],
    min: 1050000, max: 1350000, provisional: true,
  }),
  mkProfile({
    id: "QFL-064", batch: 7, batchLabel: "POS fleet, assurance, deployment and production", pages: "261-264",
    classification: "pos_interest", title: "POS Production Supervisor", department: "Point-of-Sale Terminals", productLine: "Point of Sale (POS)",
    reportsTo: "Production Manager", engagement: "Proposed direct role", workPattern: "Assigned site shifts",
    overview: "Lead controlled POS assembly and pack tested terminals for authorised deployment. Proposed role subject to funding.",
    responsibilities: [
      { section: "Terminal build control and serial custody", items: ["Verify terminal models, approved firmware, assembly instructions and first-unit results before volume builds.", "Reconcile tested, held, reworked and packed serials and transfer accepted batches to Outgoing Quality."] },
    ],
    decisionAuthority: "Hold wrong builds. No live activation at assembly.",
    required: ["Experience supervising electronics or connected device assembly.", "Ability to verify build configurations, maintain complete serial/test records and coach shifts."],
    preferred: ["Payment terminal, telecom hardware or firmware-controlled assembly."],
    evidence: "Describe how you would contain terminals with the wrong build before packing and reconcile the affected serials.",
    measures: [["Serial and build accuracy", "Correct model, firmware and device IDs."], ["Production testing", "First-pass yield and retest evidence."], ["Custody", "Discrepancies between assembly and handover."]],
    min: 675000, max: 825000, provisional: true,
  }),
];

