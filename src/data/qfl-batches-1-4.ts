import type { StructuredJd } from "@/db/schema";

export interface RawCatalogueProfile {
  sourceId: string;
  batch: number;
  batchLabel: string;
  sourcePages: string;
  sourceRevision: string;
  classification: "employment" | "expatriate" | "pos_interest" | "contracted_service";
  title: string;
  department: string;
  productLine: string;
  location: string;
  workPattern: string;
  workArrangement: "on_site" | "hybrid" | "remote";
  reportsTo: string;
  engagement: string;
  legacyApplyNote?: string;
  pdfStatusTag?: string;
  structuredJd: StructuredJd;
}

const DEFAULT_LOC = "On-site at QFL's Enugu office and factory";
const STD_RELOC =
  "The role is on-site in Enugu. Candidates relocating arrange their own move and accommodation unless QFL separately confirms relocation support in writing for a designated key hire.";
const EXPAT_TERMS =
  "For eligible expatriate hires, relocation and assignment support can include furnished housing in Enugu, local transport and security support, work permits, medical cover and two economy home trips per assignment year, subject to written terms.";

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
  whyJoin?: string;
  measures: [string, string][];
  min: number;
  max: number;
  currency?: "NGN" | "USD";
  bonus?: number | null;
  profitShare?: boolean;
  commission?: boolean;
  provisional?: boolean;
  expat?: boolean;
  vendorTerms?: string;
  pdfStatusTag?: string;
}): RawCatalogueProfile {
  const cur = input.currency || "NGN";
  const sym = cur === "USD" ? "US$" : "₦";
  const compText = `${sym}${input.min.toLocaleString("en-US")} to ${sym}${input.max.toLocaleString("en-US")} gross per month. Negotiable based on relevant experience.`;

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
      input.pdfStatusTag === "leadership_plan"
        ? "Retained for leadership plan; applications open when QFL confirms a vacancy."
        : `Legacy PDF instruction directed CV submission to hello@wicrypt.com (replaced by QFL Careers portal).`,
    pdfStatusTag: input.pdfStatusTag,
    structuredJd: {
      overview: input.overview,
      responsibilities: input.responsibilities,
      decisionAuthority: input.decisionAuthority,
      requiredQualifications: input.required,
      preferredExperience: input.preferred,
      evidencePrompt: input.evidence,
      whyJoinQfl: input.whyJoin,
      performanceMeasures: input.measures.map(([metric, description]) => ({ metric, description })),
      compensationText: compText,
      salaryMin: input.min,
      salaryMax: input.max,
      salaryCurrency: cur,
      salaryPeriod: "monthly",
      salaryBasis: "gross",
      salaryNegotiable: true,
      salaryProvisional: Boolean(input.provisional),
      bonusTargetPercent: input.bonus ?? null,
      profitSharingEligible: Boolean(input.profitShare),
      commissionEligible: Boolean(input.commission),
      relocationPolicy: input.expat ? EXPAT_TERMS : STD_RELOC,
      expatriateTerms: input.expat ? EXPAT_TERMS : null,
      vendorSubmissionTerms: input.vendorTerms || null,
    },
  };
}

export const BATCHES_1_TO_4: RawCatalogueProfile[] = [
  // ================= BATCH 01 · Launch leadership and telecom sales =================
  mkProfile({
    id: "QFL-001", batch: 1, batchLabel: "Launch leadership and telecom sales", pages: "9-12",
    classification: "expatriate", title: "Head of Factory Operations", department: "Factory Operations",
    productLine: "Shared Operations", reportsTo: "Chairman / CEO", engagement: "Expatriate assignment",
    overview: "Lead the commissioning and operation of QFL's electronics plant in Enugu. Own the conditions for safe, repeatable output across lighting and telecom lines, and build a local leadership team capable of running the plant through changeovers, failures and volume increases.",
    responsibilities: [
      { section: "Factory commissioning and production transfer", items: ["Own site and line readiness from utilities and equipment trials through witnessed acceptance and closure of commissioning defects.", "Lead installation and acceptance with equipment suppliers; verify repeatable placement, inspection, reflow and test capability.", "Agree pilot and production release sequence with Product & Engineering, Quality and Supply Chain."] },
      { section: "Operating plan, reliability and local capability transfer", items: ["Turn customer demand and kit availability into a practical line and shift plan balancing equipment hours, changeovers and maintenance.", "Direct Production, Maintenance and HSE & Facilities managers; preserve independent Quality release.", "Build qualified deputy coverage from line leaders through plant management and translate China training into controlled station instructions."] },
    ],
    decisionAuthority: "May stop a line and authorise operational restart after applicable engineering, maintenance and safety clearances. Product release and quality-hold disposition remain with Quality.",
    required: [
      "At least 10 years in electronics manufacturing operations with senior responsibility for production, maintenance and team performance.",
      "Evidence of commissioning or materially upgrading an SMT line and stabilising it at production volume.",
      "Hands-on understanding of placement, reflow, solder paste inspection (SPI), automated optical inspection (AOI) and production testing.",
      "Demonstrated improvement in yield, uptime or conversion cost with measurable results and retained controls.",
      "Ability to coach supervisors and technicians, verify competence and develop a local successor.",
    ],
    preferred: [
      "Around 15 years of relevant experience and direct experience with Hanwha DECAN S1/S2 or comparable placement equipment.",
      "Lighting or connected-device manufacturing, supplier-led installation and multilingual cross-border team development.",
      "Engineering qualification or equivalent technical and operational leadership record.",
    ],
    evidence: "Describe a line you commissioned, the acceptance criteria you controlled and the operating results you can substantiate. Explain how you handed the line over to a qualified local team.",
    whyJoin: "Shape the operating standards of a new electronics plant and develop the local team that will carry them forward.",
    measures: [
      ["Schedule attainment", "Released good units versus the operating plan, with missed shifts explained."],
      ["Reliability", "Equipment availability, downtime by cause and verified closure of recurring failures."],
      ["Yield and conversion cost", "First-pass yield, assembly loss and conversion cost on comparable lines."],
      ["Safety and workforce readiness", "Sign-off on restart, corrective-action closure and qualified deputy coverage."],
    ],
    min: 6000, max: 7500, currency: "USD", bonus: 25, profitShare: true, expat: true,
  }),
  mkProfile({
    id: "QFL-002", batch: 1, batchLabel: "Launch leadership and telecom sales", pages: "13-16",
    classification: "expatriate", title: "Global Head of Sales & Commercial", department: "Global Commercial",
    productLine: "Shared Operations", reportsTo: "Chairman / CEO", engagement: "Expatriate assignment",
    workPattern: "International and domestic business travel",
    overview: "Build QFL's commercial system across lighting, telecom equipment and approved new categories. Own group route-to-market, strategic accounts, pricing architecture and export development while giving the Nigeria commercial team a clear mandate to execute.",
    responsibilities: [
      { section: "Commercial strategy and international expansion", items: ["Set segment, channel and market priorities by product line with separate plans for high-volume lighting and longer-cycle telecom hardware.", "Lead key international negotiations with operators, distributors, integrators and prospective OEM partners.", "Agree pricing tiers, discount limits, warranty assumptions and exceptions with Finance and Product."] },
      { section: "Commercial operations and cash protection", items: ["Lead Head of Sales & Commercial (Nigeria) and Marketing & Brand Manager.", "Convert customer forecasts into planning input the factory can use and enforce credit boundaries with Finance.", "Coach local commercial leadership in international tenders, channel negotiation and forecast discipline."] },
    ],
    decisionAuthority: "Sets group commercial policy within delegated limits. Nonstandard pricing, credit and contractual exceptions follow approval routes. Product commitments require technical evidence.",
    required: [
      "At least 10 years in international hardware sales, commercial leadership or business development.",
      "Evidence of building distributor, operator or enterprise business through repeat orders and cash collection.",
      "Experience with export channels, strategic bids, pricing governance and commercial profitability.",
      "Proven ability to lead country commercial teams and transfer repeatable sales systems.",
      "Ability to read a manufacturing lead-time plan and make buyer commitments reflecting real supply.",
    ],
    preferred: [
      "Telecom equipment or electrical products sold across multiple African markets.",
      "OEM/ODM relationships, operator trials or distributor activation inside a manufacturing business.",
    ],
    evidence: "Show a channel or market you built, how you priced it and how you verified the first transactions and repeat demand. Include an example where you declined a commercially weak order.",
    whyJoin: "Build the commercial route from an Enugu factory to national and international customers and help local leaders take ownership of it.",
    measures: [
      ["Growth quality", "Signed value and accepted sales by category, channel and market."],
      ["Commercial margin", "Realised selling price and contribution after agreed commercial costs."],
      ["Export development", "Qualified international pipeline, partner activation and repeat orders."],
      ["Cash and forecast quality", "Cleared collections, overdue exposure and variance against committed forecasts."],
    ],
    min: 5250, max: 6750, currency: "USD", bonus: 25, profitShare: true, expat: true,
  }),
  mkProfile({
    id: "QFL-003", batch: 1, batchLabel: "Launch leadership and telecom sales", pages: "17-20",
    title: "Head of Sales & Commercial, Nigeria", department: "Nigeria Commercial",
    productLine: "Shared Operations", reportsTo: "Global Head of Sales & Commercial", workPattern: "Business travel across Nigeria",
    overview: "Build the national sales organisation for QFL's Enugu-made products. Own sales execution, distributor and enterprise performance, and cash collection in Nigeria.",
    responsibilities: [
      { section: "Nigeria strategy and account coverage", items: ["Convert group commercial priorities into national category, territory and account plans for lighting and enterprise hardware.", "Build regional dealer coverage separating sell-in, repeat order and collection evidence.", "Lead Lighting & Telecom BU Sales Leads, Sales Operations and Customer Experience."] },
      { section: "Forecast, controls and collections", items: ["Submit buyer-backed order forecasts aligned with Operations, Procurement and Product.", "Approve standard offers within mandate; require Finance clearance for customer credit and tie collections to confirmed buyer acceptance."] },
    ],
    decisionAuthority: "Leads national commercial execution and standard offers under mandate. Finance clears credit. Technical claims require Product & Engineering or Quality approval.",
    required: [
      "Senior national sales leadership in Nigerian hardware, electrical products, consumer technology or adjacent distribution.",
      "Documented growth of distributor and direct enterprise accounts with responsibility for margin and collections.",
      "Experience managing territory and key-account teams, sales operations and forecasts.",
    ],
    preferred: ["Experience launching a locally manufactured product or managing both dealer and enterprise routes to market."],
    evidence: "Describe the national business you led, the teams and channels you owned, and the figures that show your contribution to growth, margin and cash collection.",
    whyJoin: "Build nationwide demand for Nigerian-made electronics with direct influence over the teams, channels and routines that serve customers.",
    measures: [
      ["Nigeria commercial performance", "Accepted net sales, gross margin and sales mix by category."],
      ["Channel health", "Active dealers, repeat orders and distribution productivity per territory."],
      ["Strategic accounts", "Operator and enterprise contract wins and pilot-to-order conversion."],
      ["Cash and predictability", "Overdue customer exposure and forecast accuracy."],
    ],
    min: 5000000, max: 7000000, bonus: 20, profitShare: true,
  }),
  mkProfile({
    id: "QFL-004", batch: 1, batchLabel: "Launch leadership and telecom sales", pages: "21-24",
    title: "Head of Finance", department: "Finance & Corporate Services",
    productLine: "Corporate Services", reportsTo: "Chairman / CEO",
    overview: "Own QFL's financial control and provide the Chairman / CEO with a reliable view of cash, margin and operating exposure as the factory moves from commissioning into regular output.",
    responsibilities: [
      { section: "Treasury, working capital and factory costing", items: ["Set liquidity and cash forecasting routines covering supplier deposits, imports, payroll, receipts and capex.", "Own product costing from kit purchases through landed cost, conversion, scrap and finished inventory.", "Lead the Financial Controller through month-end reconciliations and variance analysis."] },
      { section: "Controls and corporate governance", items: ["Establish delegated signing limits, independent payment approvals and customer credit controls.", "Provide leadership across Finance and assigned HR, IT and Legal functions."] },
    ],
    decisionAuthority: "Controls credit and expenditure within signed delegations. Maintains independent release of payments and journal approvals.",
    required: [
      "Senior finance leadership in manufacturing, distribution or stock-intensive operations.",
      "Professional accounting qualification such as ACA, ACCA or recognised equivalent.",
      "Demonstrated ownership of reporting, treasury, cash conversion, inventory valuation, product costing and FX purchasing.",
    ],
    preferred: ["Electronics manufacturing, import-linked funding, inventory finance or ERP implementation."],
    evidence: "Bring an example of a working-capital or inventory-costing decision you led. Explain the source records, trade-offs, controls and financial outcome.",
    whyJoin: "Design the financial controls and operating insight that allow a new factory to scale without losing sight of cost, cash or accountability.",
    measures: [
      ["Cash conversion", "Collections, working capital by inventory and customer exposure."],
      ["Reporting integrity", "Close timeliness, unreconciled balances and resolution of audit findings."],
      ["Budget control", "Operating and capital variance with drivers explained."],
      ["Margin visibility", "Reliable product and category contribution including landed and conversion costs."],
    ],
    min: 4500000, max: 5500000, bonus: 20, profitShare: true,
  }),
  mkProfile({
    id: "QFL-005", batch: 1, batchLabel: "Launch leadership and telecom sales", pages: "25-28",
    title: "Chief Security Officer", department: "Site Security",
    productLine: "Site Security", reportsTo: "Chairman / CEO",
    overview: "Lead physical security for the Enugu operation. Protect employees, visitors, equipment, inventory and evidence while keeping access and goods movement compatible with daily factory work.",
    responsibilities: [
      { section: "Site security policy and contractor governance", items: ["Maintain site risk assessments and goods-movement controls with Factory Operations and Stores.", "Lead Security Operations Manager and set contracted guarding standards, rosters and corrective actions."] },
      { section: "Incident management and asset protection", items: ["Coordinate first response and continuity with HSE, Operations and leadership.", "Commission impartial investigations, protect evidence custody and coordinate access-system governance with IT."] },
    ],
    decisionAuthority: "Can apply site restrictions within delegated policy. Escalates serious incidents and legal matters through agreed channels.",
    required: [
      "Leadership experience in physical security for a corporate, industrial or logistics controlled site.",
      "Evidence of managing multi-shift teams, guarding providers and operational incident response.",
      "Practical experience with risk assessment, incident evidence, access governance and confidential investigations.",
    ],
    preferred: ["Industrial plant start-up, security vendor procurement or oversight of multiple facilities."],
    evidence: "Describe a significant incident or contract-service problem you managed. Explain the controls you set, evidence you relied on and what changed afterward.",
    whyJoin: "Create the site security standards that let a growing plant protect its people and assets while operating efficiently.",
    measures: [
      ["Coverage and contractor performance", "Verified shifts covered, relief readiness and unresolved service failures."],
      ["Incident response", "Prompt escalation, documentation quality and tracked recovery actions."],
      ["Loss and access control", "Verified shrinkage and access incidents with recurring causes investigated."],
    ],
    min: 2200000, max: 2800000, bonus: 15, profitShare: true,
  }),
  mkProfile({
    id: "QFL-006", batch: 1, batchLabel: "Launch leadership and telecom sales", pages: "29-32",
    title: "Production Manager", department: "Production",
    productLine: "Shared Operations", reportsTo: "Head of Factory Operations",
    overview: "Turn the factory plan into reliable output across lighting and telecom shifts. Own work-order execution, shift staffing, yield and quantity reconciliation while preserving defect containment.",
    responsibilities: [
      { section: "Work orders, shifts and line yield", items: ["Convert approved production schedules into work orders, line allocations and shift targets.", "Lead lighting and telecom supervisors, production test technicians and packing staff.", "Monitor good units, changeover losses, rework and downtime by line."] },
      { section: "Quality traceability and equipment readiness", items: ["Set shift-end reconciliation for material issued, units started, good output, held quantities and scrap.", "Stop suspect work and hand disposition to Quality; coordinate planned maintenance around work orders."] },
    ],
    decisionAuthority: "Can stop affected work and resequence approved jobs within schedule constraints. Quality retains release authority.",
    required: [
      "Manufacturing production management experience across several shifts or lines with measurable output.",
      "Hands-on experience with labour planning, production records, line balancing, shift handover and material reconciliation.",
      "Experience coaching supervisors through changeovers or pilot transfer.",
    ],
    preferred: ["Electronics, lighting, SMT or SKD assembly experience and MES/ERP usage."],
    evidence: "Describe a production plan you recovered after a shortage, breakdown or yield loss. Explain how you protected the quality hold and reconciled quantities at shift end.",
    whyJoin: "Establish the daily discipline that converts kits, labour and equipment into reliable finished products at scale.",
    measures: [
      ["Good output versus plan", "Good units by work order, line and shift."],
      ["Yield and rework", "First-pass yield, final approved output and loss by cause."],
      ["Changeover and downtime", "Time lost per line, repeat causes and recovery actions."],
    ],
    min: 2200000, max: 2800000, bonus: 15,
  }),
  mkProfile({
    id: "QFL-007", batch: 1, batchLabel: "Launch leadership and telecom sales", pages: "33-36",
    title: "Quality Manager", department: "Quality Assurance",
    productLine: "Shared Operations", reportsTo: "Head of Product & Engineering, with direct escalation to the Chairman / CEO",
    overview: "Lead independent quality assurance from incoming materials to finished-device release and field feedback. Build a quality system that proves which parts went into a product, which tests it passed and what happened if it failed.",
    responsibilities: [
      { section: "Quality system, inspection and release", items: ["Manage controlled specifications, work instructions, inspection plans and change records.", "Lead Quality Systems & Compliance Engineer and incoming, process and outgoing inspectors.", "Issue final signed release status to Stores after verifying lot/serial scope and test evidence."] },
      { section: "Containment, CAPA and audits", items: ["Stop affected production or block shipment if measurements or evidence fail the control plan.", "Lead root-cause and corrective-action investigations verifying effectiveness before closure.", "Plan internal audits and agree supplier corrective actions with Procurement."] },
    ],
    decisionAuthority: "Independent authority to block any lot and sign final release after documented checks. Escalates serious risk directly to the Chairman / CEO.",
    required: [
      "Quality management experience in electronics or traceable manufacturing.",
      "Evidence of leading incoming, process and final quality controls including sampling and independent release.",
      "Ability to manage controlled changes, test records, lot/serial traceability and structured root-cause CAPA.",
    ],
    preferred: ["ISO 9001 audit experience and optical, electrical, wireless or device-level test evidence."],
    evidence: "Describe an incident where you stopped release or contained an escaped defect. Explain how you established the affected scope, decided disposition and verified correction.",
    whyJoin: "Build independent quality capability into the factory's launch and influence the reliability of products shipped to customers.",
    measures: [
      ["Customer and factory defects", "Escaped defects and repeat failures by part, product or process."],
      ["Containment", "Accuracy of affected-lot tracing, hold age and documented release decisions."],
      ["Corrective action", "Closure timeliness and independent evidence that failures do not recur."],
    ],
    min: 1600000, max: 2000000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-008", batch: 1, batchLabel: "Launch leadership and telecom sales", pages: "37-40",
    title: "Maintenance Manager / Senior Engineer", department: "Maintenance & Reliability",
    productLine: "Shared Operations", reportsTo: "Head of Factory Operations",
    overview: "Keep factory equipment, test assets and utilities ready for safe production. Own preventive maintenance and recovery while building local technical capability to prevent repeat interruptions.",
    responsibilities: [
      { section: "Asset readiness and breakdown recovery", items: ["Build asset register, preventive maintenance intervals and critical spares coverage with Supply Chain.", "Lead initial fault diagnosis across electrical, mechanical and controls systems with safe isolation and handback."] },
      { section: "Commissioning and team development", items: ["Witness machine and utility handovers and keep service evidence separate from calibration records.", "Coach technicians in fault-finding, safe isolations and relief coverage."] },
    ],
    decisionAuthority: "Declares equipment service status and maintenance restrictions within competence. Head of Factory Operations authorises restart.",
    required: [
      "Industrial maintenance leadership covering production equipment and utilities.",
      "Engineering or technical trade qualifications and ability to troubleshoot electrical and mechanical systems.",
      "Experience designing preventive maintenance routines, spares control and safe isolation handbacks.",
    ],
    preferred: ["Electronics assembly lines, SMT equipment, compressors, power distribution or CMMS."],
    evidence: "Provide a reliability example that shows the fault, your diagnostic decision, the safe restart checks and the measured change in recurring downtime.",
    whyJoin: "Build the local maintenance system around modern electronics equipment and see reliability improve through your team's work.",
    measures: [
      ["Preventive maintenance", "Completion on schedule and overdue critical work by asset."],
      ["Downtime", "Unplanned downtime, mean repair time and repeat failures."],
      ["Spares readiness", "Coverage of critical parts and stockout delays."],
    ],
    min: 1350000, max: 1650000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-009", batch: 1, batchLabel: "Launch leadership and telecom sales", pages: "41-44",
    title: "Health, Safety & Environment and Facilities Manager", department: "HSE & Facilities",
    productLine: "Shared Operations", reportsTo: "Head of Factory Operations",
    overview: "Lead workplace health, safety, environment and facilities readiness for QFL's Enugu plant with clear authority to stop unsafe work.",
    responsibilities: [
      { section: "Risk assessment and contractor controls", items: ["Maintain risk assessments for machinery, electrical systems, maintenance and contractor work.", "Establish induction, permits and qualified authorisation for hazardous tasks."] },
      { section: "Emergency response and facilities", items: ["Maintain emergency response plans, drills and incident investigations.", "Coordinate servicing of building services, emergency systems, water, ventilation and utilities."] },
    ],
    decisionAuthority: "Stops unsafe work and specifies clearance evidence needed for resumption.",
    required: [
      "Industrial HSE experience covering incident response, workplace inspection and corrective-action verification.",
      "Relevant safety training/certification applied at an operating factory, construction or utilities site.",
      "Experience with contractor permits, emergency exercises and workplace investigations.",
    ],
    preferred: ["Electronics manufacturing, multi-shift facilities management or qualified safety auditing."],
    evidence: "Describe a hazard or incident you managed, how you decided whether work could continue, and what evidence you used to confirm the corrective action worked.",
    whyJoin: "Shape how a new facility controls operational risk and build the habits that keep employees and contractors safe as work expands.",
    measures: [
      ["Critical hazards", "Open hazards, action ageing and verified closure by risk priority."],
      ["Permits and contractor readiness", "Induction completion, documented approvals and confirmed handback."],
      ["Facilities reliability", "Availability of critical building services and planned inspections."],
    ],
    min: 1050000, max: 1350000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-010", batch: 1, batchLabel: "Launch leadership and telecom sales", pages: "45-48",
    title: "BU Sales Lead, Telecom & Enterprise", department: "Telecom & Enterprise Sales",
    productLine: "Telecom Equipment", reportsTo: "Head of Sales & Commercial, Nigeria",
    workPattern: "Domestic and international business travel",
    overview: "Build the commercial engine for QFL's telecom and enterprise hardware business. Own the segment's revenue, gross margin, strategic accounts and market expansion, connecting buyer requirements with verified factory delivery.",
    responsibilities: [
      { section: "Business unit growth and operator sales", items: ["Build annual, quarterly and monthly commercial plans for mobile operators, ISPs, enterprises, government and institutional customers.", "Sell routers, 4G/5G CPE, Wi-Fi access points and approved network hardware; lead discovery, demos and technical trials with Product & Engineering."] },
      { section: "Tenders, credit risk and team leadership", items: ["Lead RFP/tender responses and negotiate pricing tiers, delivery schedules, warranty and documented acceptance terms.", "Work with Finance on credit clearance, deposits and collections; coach Key Account Managers."] },
    ],
    decisionAuthority: "Owns the telecom quota and commercial proposal within mandate. Finance approves credit and exceptions. Product & Engineering verifies technical commitments.",
    required: [
      "At least seven years in relevant B2B sales or business development, including three or more years in senior sales, strategic accounts or commercial leadership.",
      "Track record winning substantial telecom equipment, enterprise networking or related technology contracts.",
      "Strong understanding of operator, ISP and enterprise procurement with credible relationships in Nigeria and African telecom markets.",
      "Ability to lead multi-stakeholder technical trials, bids and commercial negotiations from discovery through customer acceptance.",
      "Degree in Engineering, Telecommunications, Computer Science, Business, Marketing or related field.",
    ],
    preferred: [
      "Ten or more years of relevant experience including national or cross-border hardware sales and product launch work.",
      "Direct sales of 4G/5G CPE, routers, access points, fibre or enterprise networking with operator acceptance/certification knowledge.",
      "Experience managing hardware BU profitability, budgets or OEM/distribution relationships; MBA helpful.",
    ],
    evidence: "Describe two significant hardware deals. State your personal role, the decision-makers, the product or pilot scope, the commercial outcome and how customer acceptance and payment were verified.",
    whyJoin: "Develop operator and enterprise accounts for locally manufactured hardware with direct access to the engineers and factory team delivering the product.",
    measures: [
      ["Revenue and volume", "Accepted net sales and units by operator, distributor and channel."],
      ["Profitability", "Business-unit margin and contribution with exceptions visible."],
      ["Pipeline and market development", "Qualified deal value, pilot conversion and strategic contracts."],
      ["Retention and collections", "Repeat orders, account growth, overdue balances and cleared receipts."],
    ],
    min: 2700000, max: 3300000, bonus: 18, commission: true,
  }),

  // ================= BATCH 02 · Product, engineering and supply chain leads =================
  mkProfile({
    id: "QFL-011", batch: 2, batchLabel: "Product, engineering and supply chain leads", pages: "49-52",
    title: "Head of Product & Engineering", department: "Executive Leadership", productLine: "Shared Operations",
    reportsTo: "Chairman / Chief Executive Officer", pdfStatusTag: "leadership_plan",
    overview: "Own the product portfolio and take electronics from requirements through validated design and controlled handover to manufacturing.",
    responsibilities: [
      { section: "Portfolio choices and design review", items: ["Set portfolio priorities and own product economics, roadmap and requirements across lighting, telecom and POS.", "Chair design reviews requiring traceable BOM, revision-controlled instructions and validated pilot results before factory transfer."] },
    ],
    decisionAuthority: "Approve technical baselines. The Quality Manager controls release.",
    required: ["Product and engineering leadership in physical electronics or connected devices.", "Evidence of taking hardware through validation, pilot and factory transfer.", "Ability to make trade-offs among requirements, landed cost, reliability and manufacturability."],
    preferred: ["Experience across wireless devices, lighting or payment terminals and supplier-led design."],
    evidence: "Give an example of cancelling, redesigning or transferring a product. Explain the evidence, economics and ownership after handover.",
    measures: [["Roadmap delivery", "Approved gates delivered against committed sequence."], ["Engineering change closure", "Controlled changes and regression evidence."], ["Product economics and reliability", "Margin impact and field failure trends."]],
    min: 6250000, max: 7750000, bonus: 20, profitShare: true,
  }),
  mkProfile({
    id: "QFL-012", batch: 2, batchLabel: "Product, engineering and supply chain leads", pages: "53-56",
    title: "Head of Supply Chain & Procurement", department: "Supply Chain & Warehouse", productLine: "Shared Operations",
    reportsTo: "Head of Product & Engineering", pdfStatusTag: "future_recruitment",
    overview: "Lead procurement, imports, material planning and stores for an electronics manufacturing operation.",
    responsibilities: [
      { section: "Supplier selection and materials execution", items: ["Develop supplier base in China and Nigeria with documented alternates for line-stopping components.", "Manage Purchase, Planning, Stores and Imports as one workflow tied to confirmed production and Finance controls."] },
    ],
    decisionAuthority: "Select approved suppliers under delegation. No payment release.",
    required: ["Supply-chain leadership in manufacturing or imported hardware.", "Evidence of managing suppliers, landed costs, planning and logistics.", "Ability to model shortages and rebalance production plans without weakening controls."],
    preferred: ["Electronics component sourcing and China-to-Nigeria import experience."],
    evidence: "Describe a late import or supplier nonconformity and how you recovered the build plan while protecting cost, quality and working capital.",
    measures: [["Supplier delivery", "Orders received complete within agreed window."], ["Material shortage", "Jobs delayed, cause and recovery time."], ["Landed variance", "Contracted vs actual landed cost."]],
    min: 2200000, max: 2800000, bonus: 15,
  }),
  mkProfile({
    id: "QFL-013", batch: 2, batchLabel: "Product, engineering and supply chain leads", pages: "57-60",
    title: "Product Manager, Lighting", department: "Product & Engineering", productLine: "LED Lighting",
    reportsTo: "Head of Product & Engineering", pdfStatusTag: "future_recruitment",
    overview: "Own lighting requirements and guide LED bulbs and panels from market evidence through product release.",
    responsibilities: [
      { section: "Lighting portfolio and lifecycle", items: ["Translate installer and distributor feedback into wattage, form factor, light output and warranty requirements.", "Maintain model/variant register and agree optical/electrical test evidence with Test and Quality."] },
    ],
    decisionAuthority: "Draft variants. Obtain technical sign-off before printing.",
    required: ["Product ownership or technical commercial experience with lighting or electrical products.", "Evidence of writing traceable requirements or managing packaging and warranty claims."],
    preferred: ["LED lamps or panels, distributor research or factory pilot work."],
    evidence: "Show a product brief or packaging claim you corrected after a change in specification or test evidence.",
    measures: [["Claim accuracy", "Packaging and sales claims with traceable test evidence."], ["Launch readiness", "Approved variants released against agreed dates."], ["Returns", "Failure trends by model, lot and stated cause."]],
    min: 1600000, max: 2000000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-014", batch: 2, batchLabel: "Product, engineering and supply chain leads", pages: "61-64",
    title: "Product Manager, Telecom", department: "Product & Engineering", productLine: "Telecom Equipment",
    reportsTo: "Head of Product & Engineering", pdfStatusTag: "future_recruitment",
    overview: "Define telecom products that meet operator and enterprise needs and can be built and supported reliably.",
    responsibilities: [
      { section: "Telecom roadmap and customer acceptance", items: ["Turn operator and enterprise needs into testable requirements for routers, access points and CPE.", "Agree pilot configurations, acceptance tests and evidence ownership with operator teams."] },
    ],
    decisionAuthority: "Define requirements. No undocumented feature promises.",
    required: ["Product ownership or solutions experience with networking or telecom hardware.", "Ability to write testable requirements and lead buyer acceptance processes."],
    preferred: ["Operator trials for 5G CPE or Wi-Fi devices."],
    evidence: "Describe turning a buyer's network requirement into an agreed pilot with measurable acceptance criteria.",
    measures: [["Trial results", "Pass rate and reasons for repeat or extension."], ["Requirement closure", "Open requirements by owner and validation method."], ["Field quality", "Verified failures by model and software release."]],
    min: 1800000, max: 2200000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-015", batch: 2, batchLabel: "Product, engineering and supply chain leads", pages: "65-68",
    title: "Hardware and Radio-Frequency Engineer", department: "Product & Engineering", productLine: "Telecom Equipment",
    reportsTo: "Head of Product & Engineering",
    overview: "Validate electronic assemblies and radio-frequency performance so QFL can build and troubleshoot repeatable hardware.",
    responsibilities: [
      { section: "Board, RF validation and diagnostics", items: ["Review PCB designs, schematics, datasheets and approved part lists.", "Build reproducible test evidence for antenna behaviour, bench measurements and intermittent faults."] },
    ],
    decisionAuthority: "Recommend changes. Head of Product & Engineering approves substitutions.",
    required: ["Electronics engineering training or verified lab work.", "Practical board debugging and bench instrument use for reproducible measurements.", "Ability to interpret schematics, datasheets and hardware revisions."],
    preferred: ["Antenna or RF validation for Wi-Fi, cellular or telecom products."],
    evidence: "Describe a failed electronic or RF measurement, how you narrowed the cause and what data changed your recommendation.",
    measures: [["Diagnostics", "Elapsed time and quality of root-cause evidence."], ["Validation progress", "Required checks traceable to approved revision."], ["Reliability", "Repeat defects from validated hardware causes."]],
    min: 900000, max: 1200000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-016", batch: 2, batchLabel: "Product, engineering and supply chain leads", pages: "69-72",
    title: "Firmware / Embedded Engineer", department: "Product & Engineering", productLine: "Telecom Equipment",
    reportsTo: "Head of Product & Engineering",
    overview: "Create and maintain controlled firmware builds for connected electronics and manufacturing test.",
    responsibilities: [
      { section: "Embedded development and regression", items: ["Implement and debug embedded software in C, C++ or embedded Linux and maintain versioned builds with rollback instructions.", "Develop regression tests on representative hardware and support Production and Test."] },
    ],
    decisionAuthority: "Prepare releases. A separate reviewer must validate the release.",
    required: ["Practical embedded development with C, C++ or embedded Linux.", "Experience debugging physical devices, controlling firmware versions and writing repeatable regression checks."],
    preferred: ["Networking firmware, board bring-up or production provisioning experience."],
    evidence: "Describe a firmware regression where you controlled affected versions, diagnosed the issue and proved that recovery worked.",
    measures: [["Regression quality", "Coverage and pass rate for critical device behaviours."], ["Release defects", "Escaped issues by firmware and hardware revision."], ["Recovery", "Successful rollback during controlled tests."]],
    min: 1100000, max: 1400000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-017", batch: 2, batchLabel: "Product, engineering and supply chain leads", pages: "73-76",
    title: "New Product Introduction / Process Engineer", department: "Product & Engineering", productLine: "Shared Operations",
    reportsTo: "Head of Product & Engineering", pdfStatusTag: "future_recruitment",
    overview: "Translate product designs into validated assembly processes that trained factory teams can run.",
    responsibilities: [
      { section: "Process design and controlled handover", items: ["Develop station layouts, work instructions, fixtures, tooling plans and process checks from BOMs and drawings.", "Run pilot trials measuring cycle times, yield and rework prior to handover to Factory Operations."] },
    ],
    decisionAuthority: "Stop invalid processes. Head of Factory Operations accepts transfer.",
    required: ["NPI or process engineering experience in electronics manufacturing.", "Working knowledge of SMT assembly, tooling, process risk, first-article inspection and work measurement."],
    preferred: ["SMT line optimisation or design-for-manufacture reviews."],
    evidence: "Describe a pilot with unstable yield or changeover problems, and show what evidence made the process ready for handover.",
    measures: [["Pilot closure", "Open actions, accepted evidence and transfer sign-off."], ["Process stability", "First-pass yield and repeat defects by station."], ["Revision control", "Current instructions and qualified operator coverage."]],
    min: 1200000, max: 1500000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-018", batch: 2, batchLabel: "Product, engineering and supply chain leads", pages: "77-80",
    title: "Test & Certification Engineer", department: "Product & Engineering", productLine: "Shared Operations",
    reportsTo: "Head of Product & Engineering",
    overview: "Build test and certification evidence that connects product requirements to repeatable measurements.",
    responsibilities: [
      { section: "Test design and certification evidence", items: ["Translate requirements into traceable test plans by product model and revision; verify instrument calibration and fixture repeatability.", "Coordinate external laboratory submissions and track approval scope and expiry."] },
    ],
    decisionAuthority: "Reject invalid evidence. Never claim regulator approval.",
    required: ["Electronics test experience with written methods and traceable results.", "Ability to plan test coverage, judge measurement uncertainty and manage revisions and retests."],
    preferred: ["External laboratory liaison or wireless, optical or electrical test experience."],
    evidence: "Provide a sample of a requirements-to-test matrix and explain how you dealt with an invalid result or a changed model.",
    measures: [["Test coverage", "Requirements with valid results for intended revision."], ["Approval evidence", "Upcoming expiries and scope gaps visible before launch."], ["Retest performance", "Turnaround and closure of invalid tests."]],
    min: 1100000, max: 1400000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-019", batch: 2, batchLabel: "Product, engineering and supply chain leads", pages: "81-84",
    title: "Quality Systems & Compliance Engineer", department: "Quality Assurance", productLine: "Shared Operations",
    reportsTo: "Quality Manager",
    overview: "Maintain the quality system so operators and reviewers can find the right instructions and evidence.",
    responsibilities: [
      { section: "Document control and internal audits", items: ["Manage issue, revision, distribution and withdrawal of procedures and work instructions at point of use.", "Plan audits with independent reviewers and verify corrective-action effectiveness."] },
    ],
    decisionAuthority: "Raise findings. No independent audit of own work.",
    required: ["Experience maintaining quality systems, document control or production audits.", "Ability to write evidence-based findings, trace obsolete copies and verify CAPA closure."],
    preferred: ["ISO 9001 audit training or electronics quality records experience."],
    evidence: "Describe an audit finding you followed to closure and how a later check confirmed effectiveness.",
    measures: [["Document integrity", "Obsolete copies in circulation and revision accuracy."], ["Audit closure", "On-time findings with objective evidence."], ["Repeat findings", "Recurrences requiring process changes."]],
    min: 900000, max: 1100000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-020", batch: 2, batchLabel: "Product, engineering and supply chain leads", pages: "85-88",
    title: "Warehouse Manager / Store Controller", department: "Supply Chain & Warehouse", productLine: "Shared Operations",
    reportsTo: "Head of Supply Chain & Procurement",
    overview: "Control incoming, stored and dispatched materials while maintaining full lot and serial traceability.",
    responsibilities: [
      { section: "Stock custody, kitting and dispatch", items: ["Manage receipt, location control, stock counts, kitting and segregation of released, reserved and held stock.", "Run blind cycle counts with Finance witness and dispatch only after signed Quality clearance."] },
    ],
    decisionAuthority: "Dispatch only on signed clearance. No own write-off.",
    required: ["Warehouse management experience in a stock-intensive operation.", "Ability to run stock counts, investigate discrepancies, trace lot/serial movements and use ERP/inventory systems."],
    preferred: ["Electronics lot and serial control or manufacturing kitting."],
    evidence: "Describe a stock discrepancy you investigated and the records that supported the final decision.",
    measures: [["Stock accuracy", "Physical-to-system match by location, lot or serial."], ["Picking and movements", "Errors and unposted moves."], ["Dispatch reliability", "On-time signed handovers with accurate counts."]],
    min: 800000, max: 1000000, bonus: 10,
  }),

  // ================= BATCH 03 · Factory floor, inspection and maintenance =================
  mkProfile({
    id: "QFL-021", batch: 3, batchLabel: "Factory floor, inspection and maintenance", pages: "89-92",
    title: "LED Production Supervisor", department: "Factory Operations", productLine: "LED Lighting",
    reportsTo: "Production Manager", workPattern: "Assigned site shifts",
    overview: "Lead LED assembly shifts and keep each wattage, kit, label and production lot traceable.",
    responsibilities: [
      { section: "Shift readiness and lot control", items: ["Brief operators on work orders, approved LED kits, driver/cap revisions and line clearance at each wattage changeover.", "Reconcile accepted, held and returned units at handover and pause line on setup/label drift."] },
    ],
    decisionAuthority: "Pause for drift. No self-release of held units.",
    required: ["Supervisory experience on a factory line.", "Ability to read build instructions, control lots, coach line clearance and escalate defects before packing."],
    preferred: ["LED lamp, electrical assembly or high-volume manufacturing experience."],
    evidence: "Describe a shift or changeover where you prevented a model or wattage mix-up.",
    measures: [["Output", "Good units against shift plan."], ["Yield", "First-pass acceptance and defects by lot."], ["Traceability", "Correct wattage labels and reconciled hold records."]],
    min: 525000, max: 675000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-022", batch: 3, batchLabel: "Factory floor, inspection and maintenance", pages: "93-96",
    title: "Telecom Production Supervisor", department: "Factory Operations", productLine: "Telecom Equipment",
    reportsTo: "Production Manager", workPattern: "Assigned site shifts",
    overview: "Lead telecom device assembly with accurate serial records, firmware versions and test handoffs.",
    responsibilities: [
      { section: "Device configuration and serial traceability", items: ["Verify kit, board revision, approved firmware, ESD controls and test fixture at start-up.", "Reconcile scanned serials from assembly to test and packing and isolate firmware mismatches."] },
    ],
    decisionAuthority: "Stop assembly on mismatch. Escalate to the Firmware Engineer.",
    required: ["Experience supervising electronics or device assembly.", "Ability to manage serial traceability, ESD, revision controls and isolate mixed firmware batches."],
    preferred: ["Router, access point or network-device assembly experience."],
    evidence: "Explain how you would detect, contain and reconcile a configuration mix on an active device line.",
    measures: [["Traceability", "Complete matched serial, build and test records."], ["Output", "Good devices against work-order quantity."], ["Quality", "Repeat retests attributable to assembly."]],
    min: 675000, max: 825000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-023", batch: 3, batchLabel: "Factory floor, inspection and maintenance", pages: "97-100",
    title: "LED Production Operator", department: "Factory Operations", productLine: "LED Lighting",
    reportsTo: "LED Production Supervisor", workPattern: "Assigned site shifts",
    overview: "Assemble LED lighting products and record the condition and count of every batch handled.",
    responsibilities: [
      { section: "Station preparation and assembly", items: ["Verify parts, wattage markings and current work instructions before starting and after changeovers.", "Assemble products using approved tools, separate suspect units and record reconciled lot counts at handover."] },
    ],
    decisionAuthority: "Stop on mismatch. Never improvise a repair.",
    required: ["Ability to follow written work instructions and identify parts, labels and visible defects.", "Basic numeracy for lot counts and availability for assigned on-site factory shifts."],
    preferred: ["Assembly, electrical trade or practical manufacturing training."],
    evidence: "Describe how you would handle a 10W label at a station set up for a different wattage.",
    measures: [["Output", "Conforming units within shift plan."], ["Assembly quality", "Visible defects and material identification errors."], ["Count control", "Good, held and returned quantities reconciled."]],
    min: 240000, max: 310000, bonus: 5,
  }),
  mkProfile({
    id: "QFL-024", batch: 3, batchLabel: "Factory floor, inspection and maintenance", pages: "101-104",
    title: "Telecom Assembly Operator", department: "Factory Operations", productLine: "Telecom Equipment",
    reportsTo: "Telecom Production Supervisor", workPattern: "Assigned site shifts",
    overview: "Assemble telecom devices to the approved build and preserve the trail from components to finished serial number.",
    responsibilities: [
      { section: "Electronics kit assembly and traceability", items: ["Match enclosure, board and parts to current revision using approved ESD procedures.", "Scan serials, record component lots, check workmanship and quarantine damaged or mismatched units."] },
    ],
    decisionAuthority: "Quarantine suspect units. No unapproved firmware.",
    required: ["Ability to follow precise assembly instructions with small electronic parts.", "Careful visual inspection, reliable serial scanning and availability for assigned factory shifts."],
    preferred: ["Electronics assembly, device repair or ESD training."],
    evidence: "Explain how you would detect a wrong board revision and record the issue without sending the unit to Test.",
    measures: [["Assembly yield", "Conforming units at first check."], ["Serial records", "Accurate complete device scans."], ["Handling quality", "Damage or missing parts reported."]],
    min: 240000, max: 310000, bonus: 5,
  }),
  mkProfile({
    id: "QFL-025", batch: 3, batchLabel: "Factory floor, inspection and maintenance", pages: "105-108",
    title: "Production Test Technician", department: "Factory Operations", productLine: "Shared Operations",
    reportsTo: "Production Manager", workPattern: "Assigned site shifts",
    overview: "Run routine electronics production tests and produce trustworthy results for Quality and Production.",
    responsibilities: [
      { section: "Fixture checks and failure logging", items: ["Verify instrument calibration status, fixture and approved test procedure before testing.", "Log every first test and authorised retest without altering original failure records; stop unreliable fixtures."] },
    ],
    decisionAuthority: "Stop unreliable testing. Quality Manager owns disposition.",
    required: ["Practical electronics test, trade or laboratory experience or training.", "Ability to follow test steps, distinguish device vs fixture faults and preserve unaltered failure records."],
    preferred: ["Production fixtures, electrical measurements or serial-based test systems."],
    evidence: "Describe how you would handle a failed test that passes after a fixture change, including both records.",
    measures: [["Test integrity", "Complete matched result records by unit/lot."], ["False failures", "Repeat problems traced to fixtures."], ["Throughput", "Test time and queued failures."]],
    min: 450000, max: 550000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-026", batch: 3, batchLabel: "Factory floor, inspection and maintenance", pages: "109-112",
    title: "Packaging Operator", department: "Factory Operations", productLine: "Shared Operations",
    reportsTo: "Production Manager", workPattern: "Assigned site shifts",
    overview: "Pack inspected products with the correct labels, quantities and records for dispatch.",
    responsibilities: [
      { section: "Label verification and carton handover", items: ["Confirm model, destination marking and label revision; scan batches/serials and count carton contents.", "Separate mismatches or damaged goods and transfer counted packs to Warehouse Manager."] },
    ],
    decisionAuthority: "Hold mismatches. Do not authorise shipment.",
    required: ["Ability to read product labels, count accurately and follow packaging instructions.", "Availability for assigned on-site factory shifts."],
    preferred: ["Barcode scanning or warehouse packing experience."],
    evidence: "Explain what you would do if the model is correct but the destination label is wrong.",
    measures: [["Packing accuracy", "Correct model, label and quantity per carton."], ["Condition", "Damage attributable to packing."], ["Record accuracy", "Carton scan and count reconciliation."]],
    min: 220000, max: 280000, bonus: 5,
  }),
  mkProfile({
    id: "QFL-027", batch: 3, batchLabel: "Factory floor, inspection and maintenance", pages: "113-116",
    title: "Incoming Quality Control Inspector", department: "Quality Assurance", productLine: "Shared Operations",
    reportsTo: "Quality Manager", workPattern: "Assigned site shifts",
    overview: "Inspect incoming components and hold materials that cannot be matched to the approved specification.",
    responsibilities: [
      { section: "Receiving inspection and hold control", items: ["Compare received lots against purchase, revision and supplier documents using approved sampling plans.", "Segregate suspect/undocumented receipts, record evidence and notify Stores and Quality."] },
    ],
    decisionAuthority: "Hold suspect receipts until authorised disposition.",
    required: ["Experience or training in incoming inspection or dimensional/visual checks.", "Ability to compare part identities, drawing revisions and supplier records accurately."],
    preferred: ["Electronics components, packaging materials or inspection tools."],
    evidence: "Describe a sample check that caused you to hold a supplier delivery and the evidence you recorded.",
    measures: [["Receiving speed", "Elapsed time with complete evidence."], ["Defect detection", "Incoming defects caught before production."], ["Traceability", "Inspection results by supplier lot."]],
    min: 400000, max: 500000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-028", batch: 3, batchLabel: "Factory floor, inspection and maintenance", pages: "117-120",
    title: "In-Process Quality Control Inspector", department: "Quality Assurance", productLine: "Shared Operations",
    reportsTo: "Quality Manager", workPattern: "Assigned site shifts",
    overview: "Check production at the line and identify defects early enough to contain affected units.",
    responsibilities: [
      { section: "Line sampling and containment", items: ["Verify current work instructions and first articles at start-up and changeovers.", "Pause affected work on mismatch, define exposed lot/time boundary and verify authorised disposition."] },
    ],
    decisionAuthority: "Pause affected work. No release on verbal assurance.",
    required: ["Experience or training in production inspection and sampling.", "Ability to classify visible defects consistently and define affected lot/serial boundaries."],
    preferred: ["PCB assembly, lighting or telecom line inspection."],
    evidence: "Describe how you would handle two different versions of an instruction in use at one station.",
    measures: [["Coverage", "Required process and first-article checks completed."], ["Response", "Time to isolate affected scope."], ["Defect trend", "Repeat issues by workstation."]],
    min: 400000, max: 500000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-029", batch: 3, batchLabel: "Factory floor, inspection and maintenance", pages: "121-124",
    title: "Outgoing Quality Control Inspector", department: "Quality Assurance", productLine: "Shared Operations",
    reportsTo: "Quality Manager", workPattern: "Assigned site shifts",
    overview: "Verify outgoing batches and prepare the evidence Quality needs to release them for dispatch.",
    responsibilities: [
      { section: "Finished-goods audit and release dossier", items: ["Inspect finished goods against final sampling plan, matching serials, test evidence and carton labels.", "Isolate incomplete dossiers and submit release recommendation to Quality Manager."] },
    ],
    decisionAuthority: "Recommend release. Quality Manager signs final status.",
    required: ["Practical final inspection or finished-goods quality experience.", "Ability to reconcile test results, serial lists and shipment quantities."],
    preferred: ["Electronics shipment dossiers or customer acceptance documentation."],
    evidence: "Explain how you would reconcile a shipment when one serial range has incomplete test evidence.",
    measures: [["Dossier integrity", "Complete matched serial, test and packing records."], ["Escaped defects", "Issues detected post-outgoing inspection."], ["Turnaround", "Timely inspection with clear holds."]],
    min: 400000, max: 500000, bonus: 8,
  }),
  mkProfile({
    id: "QFL-030", batch: 3, batchLabel: "Factory floor, inspection and maintenance", pages: "125-128",
    title: "Electrical / Mechanical Maintenance Technician", department: "Maintenance & Reliability", productLine: "Shared Operations",
    reportsTo: "Maintenance Manager / Senior Engineer", workPattern: "Assigned site shifts",
    overview: "Maintain electrical, mechanical or machine systems within an assigned trade and authorisation.",
    responsibilities: [
      { section: "Preventive service and fault recovery", items: ["Complete scheduled services, inspections and fault-finding under approved isolation.", "Document symptoms, replaced parts and post-work checks before approved restart handback."] },
    ],
    decisionAuthority: "Refuse work outside authorisation. No unilateral restart.",
    required: ["Relevant electrical, mechanical or machine maintenance training or trade competence.", "Ability to diagnose routine faults safely, keep service records and observe isolation boundaries."],
    preferred: ["Industrial automation, electronics assembly equipment or utility maintenance."],
    evidence: "Describe one repeated machine fault and how you documented safe recovery and handback.",
    measures: [["Service completion", "Work orders completed on schedule."], ["Reliability", "Repeated faults and recovery time."], ["Spare accuracy", "Correct parts issued and logged."]],
    min: 475000, max: 625000, bonus: 8,
  }),

  // ================= BATCH 04 · Purchasing, warehouse and commercial teams =================
  mkProfile({
    id: "QFL-031", batch: 4, batchLabel: "Purchasing, warehouse and commercial teams", pages: "129-132",
    title: "Procurement & China Sourcing Officer", department: "Supply Chain & Warehouse", productLine: "Shared Operations",
    reportsTo: "Head of Supply Chain & Procurement", pdfStatusTag: "future_recruitment",
    overview: "Source electronics components and equipment with clear specifications, competitive terms and reliable supplier records.",
    responsibilities: [
      { section: "RFQs, supplier comparison and PO tracking", items: ["Issue RFQs against approved revisions and compare bids on technical fit, lead time, freight and landed charges.", "Track order confirmations and escalate bank-detail or specification changes for independent verification."] },
    ],
    decisionAuthority: "Issue authorised orders. Never change vendor bank details alone.",
    required: ["Practical supplier sourcing, price comparison and purchase-order experience.", "Ability to read component identifiers and coordinate suppliers across time zones."],
    preferred: ["Sourcing from China, electronics component buying or Mandarin proficiency."],
    evidence: "Describe a sourcing decision where price was attractive but revised specification or terms added risk.",
    measures: [["Order integrity", "Correct part, revision, quantity and terms."], ["Confirmation time", "Supplier acknowledgements."], ["Supplier variance", "Cost, quality and delivery variance."]],
    min: 850000, max: 1050000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-032", batch: 4, batchLabel: "Purchasing, warehouse and commercial teams", pages: "133-136",
    title: "Import & Logistics Officer", department: "Supply Chain & Warehouse", productLine: "Shared Operations",
    reportsTo: "Head of Supply Chain & Procurement", pdfStatusTag: "future_recruitment",
    overview: "Coordinate imports so components arrive with complete paperwork and a reliable handover to Stores.",
    responsibilities: [
      { section: "Shipping documentation and customs clearance", items: ["Match PO, commercial invoice, packing list and transport records before dispatch.", "Coordinate brokers, track arrival milestones and reconcile planned vs actual landed charges for Finance."] },
    ],
    decisionAuthority: "Coordinate broker. Do not assume an import exemption.",
    required: ["Experience in freight, import documentation or broker coordination.", "Ability to reconcile invoices, packing lists and transport records and escalate delays early."],
    preferred: ["Nigeria electronics imports, freight terms or landed-cost reporting."],
    evidence: "Describe an import discrepancy, how you resolved it and what changed in your future document checks.",
    measures: [["Arrival reliability", "Variance from expected shipping and receipt dates."], ["Document accuracy", "Errors caught pre-clearance."], ["Clearance and cost", "Clearance days and reconcilable landed charges."]],
    min: 700000, max: 900000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-033", batch: 4, batchLabel: "Purchasing, warehouse and commercial teams", pages: "137-140",
    title: "Materials Planning & Inventory Officer", department: "Supply Chain & Warehouse", productLine: "Shared Operations",
    reportsTo: "Head of Supply Chain & Procurement", pdfStatusTag: "future_recruitment",
    overview: "Translate demand, build schedules and bills of materials into usable inventory and purchase requirements.",
    responsibilities: [
      { section: "MRP and shortage planning", items: ["Calculate kit and component requirements separating physical, usable, held and reserved stock.", "Publish shortages with need dates, alternate costs and rescheduling options before lines stop."] },
    ],
    decisionAuthority: "Recommend purchases. No unilateral reserve release.",
    required: ["MRP, inventory analysis or manufacturing scheduling experience.", "Strong spreadsheet skills, BOM reading and distinction between physical and usable stock."],
    preferred: ["Electronics kit planning or ERP materials planning."],
    evidence: "Walk through a shortage calculation where some units are held or reserved.",
    measures: [["Shortages", "Count and duration of jobs missing components."], ["Plan accuracy", "Forecast vs actual receipts and builds."], ["Inventory health", "Excess, ageing and reserve exposure."]],
    min: 700000, max: 900000, bonus: 10,
  }),
  mkProfile({
    id: "QFL-034", batch: 4, batchLabel: "Purchasing, warehouse and commercial teams", pages: "141-144",
    title: "Warehouse Assistant", department: "Supply Chain & Warehouse", productLine: "Shared Operations",
    reportsTo: "Warehouse Manager / Store Controller", workPattern: "Assigned site shifts",
    overview: "Keep the warehouse accurate by recording material movements as they happen.",
    responsibilities: [
      { section: "Receiving, picking and counting", items: ["Receive, identify, put away, pick and scan stock preserving lot and serial identifiers.", "Keep held/released lots separated, perform blind counts and escalate discrepancies."] },
    ],
    decisionAuthority: "Reject undocumented transfers. No stock adjustments.",
    required: ["Ability to count accurately, match part labels and follow storage instructions.", "Availability for assigned on-site warehouse shifts."],
    preferred: ["Barcode scanning, stockroom or stock-count work."],
    evidence: "Describe what you would do if a carton is present in a location but the stock record shows another location.",
    measures: [["Pick accuracy", "Correct item, quantity and lot supplied."], ["Movement records", "Timely posting and signed handover."], ["Handling", "Stock damage and mislocations logged."]],
    min: 240000, max: 310000, bonus: 5,
  }),
  mkProfile({
    id: "QFL-035", batch: 4, batchLabel: "Purchasing, warehouse and commercial teams", pages: "145-148",
    title: "Business Unit Sales Lead, Lighting", department: "Sales, Marketing & Customer Service", productLine: "LED Lighting",
    reportsTo: "Head of Sales & Commercial, Nigeria", workPattern: "Enugu base with customer or field travel",
    overview: "Build a repeat-order dealer and distributor channel for QFL's LED bulbs and panels.",
    responsibilities: [
      { section: "Lighting channel and forecasting", items: ["Own lighting sales plan, territory priorities and regional manager coaching on dealer onboarding and product mix.", "Review sell-through, set buyer-backed forecasts and track distributor credit and collections with Finance."] },
    ],
    decisionAuthority: "Own lighting quota. Head of Finance clears credit.",
    required: ["Track record building dealer or distributor channels for physical products.", "Ability to manage territory teams, product mix, forecasts and collections with price discipline."],
    preferred: ["Lighting, electrical products or consumer durable distribution."],
    evidence: "Show a dealer or regional channel you grew. Explain stock movement, repeat orders and how you measured collections.",
    measures: [["Accepted units", "Buyer-accepted volume by product and region."], ["Channel health", "Active dealers and replenishment frequency."], ["Receivables", "Overdue exposure and cleared payments."]],
    min: 2000000, max: 2600000, bonus: 18, commission: true,
  }),
  mkProfile({
    id: "QFL-036", batch: 4, batchLabel: "Purchasing, warehouse and commercial teams", pages: "149-152",
    title: "Key Account Manager, Enterprise", department: "Sales, Marketing & Customer Service", productLine: "Telecom Equipment",
    reportsTo: "Business Unit Sales Lead, Telecom & Enterprise", workPattern: "Enugu base with customer or field travel",
    overview: "Develop enterprise and telecom accounts from technical discovery through trial, purchase and renewal.",
    responsibilities: [
      { section: "Discovery, pilots and collection ownership", items: ["Map decision-makers, procurement steps and technical owners; coordinate demos and pilots with Engineering.", "Prepare approved proposals and track POs, delivery acceptance and payment follow-up."] },
    ],
    decisionAuthority: "Quote approved tiers only. Escalate bespoke terms.",
    required: ["Enterprise sales or account management with documented outcomes.", "Ability to write proposals, coordinate technical stakeholders and drive acceptance through collections."],
    preferred: ["Telecom operators, ISPs or networking equipment sales."],
    evidence: "Describe an enterprise deal, the stakeholders, pilot evidence and steps that led to a signed order and paid invoice.",
    measures: [["Qualified demand", "Pipeline with confirmed buyers and decision dates."], ["Conversion", "Contract wins and trials becoming accepted orders."], ["Cash follow-through", "Accepted deliveries and collections progress."]],
    min: 1350000, max: 1650000, bonus: 15, commission: true,
  }),
  mkProfile({
    id: "QFL-037", batch: 4, batchLabel: "Purchasing, warehouse and commercial teams", pages: "153-156",
    title: "Regional Sales Manager", department: "Sales, Marketing & Customer Service", productLine: "LED Lighting",
    reportsTo: "Business Unit Sales Lead, Lighting", workPattern: "Enugu base with customer or field travel",
    overview: "Manage lighting sales in an assigned region from the Enugu office with regular visits to dealers and distributors.",
    responsibilities: [
      { section: "Territory execution and receivables", items: ["Set territory routes, outlet priorities and coach field sales executives.", "Confirm orders from dispatch through acceptance and payment; provide buyer-backed regional forecasts."] },
    ],
    decisionAuthority: "Manage territory. Never grant informal credit.",
    required: ["Experience managing dealer or distributor sales across a territory.", "Track record coaching field staff and improving sales coverage or repeat orders."],
    preferred: ["Electrical products or FMCG distribution experience."],
    evidence: "Describe a territory that had low availability or slow collections and what you changed.",
    measures: [["Active outlets", "Dealers with completed transactions or repeat orders."], ["Accepted volume", "Regional units by channel and mix."], ["Receivables", "Ageing and collection actions by dealer."]],
    min: 950000, max: 1250000, bonus: 15, commission: true,
  }),
  mkProfile({
    id: "QFL-038", batch: 4, batchLabel: "Purchasing, warehouse and commercial teams", pages: "157-160",
    title: "Dealer & Distributor Sales Executive", department: "Sales, Marketing & Customer Service", productLine: "LED Lighting",
    reportsTo: "Regional Sales Manager", workPattern: "Enugu base with customer or field travel",
    overview: "Recruit dealers and grow repeat sales through product demonstrations and reliable follow-up.",
    responsibilities: [
      { section: "Dealer visits and order records", items: ["Build prospect lists, demonstrate approved products and prepare quotations on published terms.", "Record visits, buyer decisions and reorder needs; support authorised collections."] },
    ],
    decisionAuthority: "Use published terms. Never collect into personal accounts.",
    required: ["Field sales, retail trade or distributor account experience.", "Ability to prepare accurate quotes, keep records and travel from Enugu."],
    preferred: ["Sales of lighting, electrical or stocked products."],
    evidence: "Explain how you handled a dealer's request for a discount or credit outside your authority.",
    measures: [["New account progress", "Qualified prospects and first accepted orders."], ["Repeat demand", "Reorders per active outlet."], ["Collection discipline", "Follow-up using approved routes."]],
    min: 575000, max: 725000, bonus: 12, commission: true,
  }),
  mkProfile({
    id: "QFL-039", batch: 4, batchLabel: "Purchasing, warehouse and commercial teams", pages: "161-164",
    title: "Sales Operations & CRM Manager", department: "Sales, Marketing & Customer Service", productLine: "Shared Operations",
    reportsTo: "Head of Sales & Commercial, Nigeria",
    overview: "Give the sales team a reliable pipeline, forecast and order record across QFL's product lines.",
    responsibilities: [
      { section: "CRM governance and incentive evidence", items: ["Configure CRM deal stages, deduplicate entries and verify acceptance evidence before locking reports.", "Reconcile signed orders, acceptances and net receipts with Finance and prepare commission-support files."] },
    ],
    decisionAuthority: "Reject unsupported stages. No payout approval.",
    required: ["Sales operations or CRM administration with strong spreadsheet skills.", "Ability to reconcile customer, transaction and forecast records into auditable reports."],
    preferred: ["Manufacturing or distributor sales operations and incentive reporting."],
    evidence: "Describe a forecast or performance report you corrected after identifying duplicates or weak stage criteria.",
    measures: [["Forecast accuracy", "Forecast vs accepted orders with slips explained."], ["Pipeline hygiene", "Stale or unsupported records and duplicates."], ["Commercial records", "Order-to-cash reconciliation consistency."]],
    min: 1050000, max: 1350000, bonus: 12,
  }),
  mkProfile({
    id: "QFL-040", batch: 4, batchLabel: "Purchasing, warehouse and commercial teams", pages: "165-168",
    title: "Marketing & Brand Manager", department: "Sales, Marketing & Customer Service", productLine: "Shared Operations",
    reportsTo: "Global Head of Sales & Commercial",
    overview: "Build QFL's product and brand presence with campaigns supported by approved technical claims.",
    responsibilities: [
      { section: "Campaign planning and claim assurance", items: ["Plan product launches, dealer materials and campaign budgets aligned with confirmed product availability.", "Require technical approval for product features/ratings and track qualified leads and conversion with Sales Ops."] },
    ],
    decisionAuthority: "Release only approved claims. Head of Product & Engineering signs technical wording.",
    required: ["Marketing leadership with evidence of running measurable product or channel campaigns.", "Strong writing/briefing skills and ability to report campaign outcomes against spend."],
    preferred: ["Electronics, lighting or distributor marketing experience."],
    evidence: "Describe a product launch campaign where you reviewed the commercial results and updated the approach.",
    measures: [["Lead quality", "Qualified leads and routed follow-up."], ["Campaign efficiency", "Spend per qualified lead."], ["Claim assurance", "Noncompliant claims caught pre-publish."]],
    min: 1600000, max: 2000000, bonus: 12,
  }),
];

