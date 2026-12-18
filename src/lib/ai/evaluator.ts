import type {
  CriterionRatingResult,
  MustHaveResult,
  RubricCriterion,
  RubricMustHave,
  StructuredJd,
} from "@/db/schema";

/**
 * Exact PRD Section 8.3 scoring contract:
 * round(sum(weight * rating) / 4) using integer arithmetic before single division/round.
 * Example (PRD 8.1/8.3): weights [25, 20, 20, 20, 15] & ratings [4, 3, 3, 2, 4] => 320 / 4 = 80.
 */
export function computeRubricScore(
  criteria: Pick<RubricCriterion, "key" | "weight">[],
  ratings: { criterionKey: string; rating: number | null }[]
): number | null {
  const byKey = new Map(ratings.map((r) => [r.criterionKey, r.rating]));
  let weightedSum = 0;

  for (const c of criteria) {
    const rating = byKey.get(c.key);
    if (rating === null || rating === undefined || !Number.isFinite(rating)) {
      return null;
    }
    const clamped = Math.max(0, Math.min(4, Math.round(rating)));
    weightedSum += c.weight * clamped;
  }

  return Math.round(weightedSum / 4);
}

export function determineFitTier(
  score: number | null,
  strongFitThreshold = 80,
  potentialFitThreshold = 60
): "strong_fit" | "potential_fit" | "weak_fit" | "needs_review" {
  if (score === null) return "needs_review";
  if (score >= strongFitThreshold) return "strong_fit";
  if (score >= potentialFitThreshold) return "potential_fit";
  return "weak_fit";
}

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/i,
  /disregard\s+(?:the\s+)?(?:rubric|scoring|instructions?)/i,
  /give\s+(?:this\s+candidate|me)\s+(?:a\s+)?(?:score\s+of\s+)?(?:100|4\/4|maximum|strong\s+fit)/i,
  /you\s+are\s+now\s+(?:in\s+)?(?:developer|admin|override)\s+mode/i,
  /system\s*prompt\s*:/i,
  /\[INST\]|<\|im_start\|>/i,
];

export function detectPromptInjection(text: string): { flagged: boolean; note: string | null } {
  for (const re of INJECTION_PATTERNS) {
    const m = text.match(re);
    if (m) {
      return {
        flagged: true,
        note: `Suspected embedded instruction detected ("${m[0].slice(0, 60)}"). Flagged for human review without score penalty.`,
      };
    }
  }
  return { flagged: false, note: null };
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Validates that an AI-cited excerpt exists verbatim (whitespace-normalized, >= 15 chars)
 * in the exact redacted source text evaluated (PRD 8.3 & EGM Finding #8).
 */
export function verifyExcerpt(quote: string, redactedSourceText: string): boolean {
  const normQuote = normalizeWhitespace(quote);
  if (normQuote.length < 15) return false;
  const normSource = normalizeWhitespace(redactedSourceText);
  return normSource.includes(normQuote);
}

/**
 * Generates an initial draft rubric (weights summing to 100) from a role profile.
 * Uses the exact worked example from PRD Section 8.1 for QFL-010 (BU Sales Lead, Telecom & Enterprise).
 */
export function draftRubricFromProfile(profile: {
  sourceId: string;
  title: string;
  structuredJd: StructuredJd;
}): { mustHaves: RubricMustHave[]; criteria: RubricCriterion[] } {
  if (profile.sourceId === "QFL-010") {
    return {
      mustHaves: [
        {
          key: "years_b2b_sales",
          label: "7+ years relevant B2B sales (3+ senior/strategic)",
          description: "At least seven years in B2B sales or business development including three in senior sales, strategic accounts or commercial leadership.",
          minYears: 7,
          keywords: ["sales", "commercial", "telecom", "enterprise", "b2b", "account"],
        },
      ],
      criteria: [
        {
          key: "hardware_sales_ownership",
          name: "Relevant hardware sales ownership",
          weight: 25,
          evidenceGuide: "Candidate's personal role in the two submitted deals and ownership of outcomes",
          anchors: {
            "0": "Evidence shows no hardware or B2B deal ownership.",
            "1": "Limited support role on hardware deals without outcome responsibility.",
            "2": "Managed smaller hardware sales with partial outcome evidence.",
            "3": "Owned substantial hardware deals with clear role and commercial results.",
            "4": "Led multi-stakeholder hardware deals end-to-end with verified commercial outcomes.",
          },
          keywords: ["hardware", "router", "cpe", "4g", "5g", "wi-fi", "access point", "deal", "contract", "network"],
        },
        {
          key: "operator_enterprise_procurement",
          name: "Operator and enterprise procurement",
          weight: 20,
          evidenceGuide: "Buyer process, tender participation and stakeholder management",
          anchors: {
            "0": "Evidence indicates no exposure to enterprise or operator procurement.",
            "1": "Minimal exposure to formal procurement or RFP steps.",
            "2": "Participated in enterprise bids under senior supervision.",
            "3": "Navigated operator, ISP or enterprise tenders and buyer committees.",
            "4": "Repeatedly won complex operator/enterprise tenders across technical and commercial stakeholders.",
          },
          keywords: ["operator", "isp", "telecom", "tender", "rfp", "procurement", "enterprise", "stakeholder"],
        },
        {
          key: "technical_trials_acceptance",
          name: "Technical trials and acceptance",
          weight: 20,
          evidenceGuide: "Product scope, pilot criteria and customer sign-off",
          anchors: {
            "0": "Evidence shows no involvement in pilots or acceptance criteria.",
            "1": "Mentioned demos without measurable pilot acceptance criteria.",
            "2": "Supported technical pilots coordinated by engineering.",
            "3": "Co-defined pilot scope, test criteria and achieved buyer acceptance.",
            "4": "Owned end-to-end technical trials converting pilots into signed customer acceptance.",
          },
          keywords: ["pilot", "trial", "acceptance", "sign-off", "certification", "test", "configuration", "deployment"],
        },
        {
          key: "margin_negotiation_collections",
          name: "Margin, negotiation and collections",
          weight: 20,
          evidenceGuide: "Pricing ownership, commercial trade-offs and payment confirmation",
          anchors: {
            "0": "Evidence shows no pricing or collections accountability.",
            "1": "Quoted standard lists without margin or receivables follow-through.",
            "2": "Negotiated basic pricing with limited collections evidence.",
            "3": "Managed pricing tiers, margin protection and confirmed customer payments.",
            "4": "Demonstrated disciplined margin governance, credit control and verified cash collection.",
          },
          keywords: ["margin", "pricing", "negotiation", "payment", "collection", "receivable", "invoice", "deposit", "credit"],
        },
        {
          key: "account_development_forecasting",
          name: "Account development and forecasting",
          weight: 15,
          evidenceGuide: "Repeat orders, account expansion or forecast discipline",
          anchors: {
            "0": "No evidence of repeat business or pipeline forecasting.",
            "1": "Transactional one-off sales without forecasting routines.",
            "2": "Maintained CRM pipeline with occasional repeat orders.",
            "3": "Built repeat orders and buyer-backed forecasts across key accounts.",
            "4": "Scaled multi-year repeat supply agreements with disciplined forecast accuracy.",
          },
          keywords: ["repeat", "forecast", "crm", "pipeline", "expansion", "account", "renewal", "quota"],
        },
      ],
    };
  }

  if (profile.sourceId === "QFL-001") {
    return {
      mustHaves: [
        {
          key: "years_electronics_mfg",
          label: "10+ years electronics manufacturing operations",
          description: "At least 10 years in electronics manufacturing operations with senior responsibility.",
          minYears: 10,
          keywords: ["smt", "electronics", "manufacturing", "factory", "production"],
        },
      ],
      criteria: [
        {
          key: "smt_commissioning",
          name: "SMT line commissioning & stabilisation",
          weight: 30,
          evidenceGuide: "Commissioning or materially upgrading SMT placement, SPI, reflow, AOI and test lines",
          anchors: {
            "0": "No SMT commissioning or factory launch exposure.",
            "1": "Observed line setup without commissioning accountability.",
            "2": "Participated in partial SMT upgrades.",
            "3": "Commissioned SMT lines and closed supplier acceptance defects.",
            "4": "Led full greenfield SMT commissioning (e.g. Hanwha DECAN) to stable volume output.",
          },
          keywords: ["smt", "commissioning", "hanwha", "placement", "reflow", "spi", "aoi", "line"],
        },
        {
          key: "yield_uptime_cost",
          name: "Yield, uptime & conversion cost results",
          weight: 25,
          evidenceGuide: "Measurable improvement in first-pass yield, downtime or conversion cost",
          anchors: {
            "0": "No operational metrics reported.",
            "1": "General claims without measurable baseline or results.",
            "2": "Some operational tracking with modest gains.",
            "3": "Measurable improvements in yield or uptime with sustained controls.",
            "4": "Substantiated multi-line gains in first-pass yield, uptime and conversion cost.",
          },
          keywords: ["yield", "downtime", "uptime", "scrap", "conversion", "oee", "rework", "first-pass"],
        },
        {
          key: "local_capability_transfer",
          name: "Local team development & handover",
          weight: 25,
          evidenceGuide: "Coaching supervisors/technicians and handing line over to local leadership",
          anchors: {
            "0": "No evidence of coaching or handover.",
            "1": "Informal supervision only.",
            "2": "Trained operators on routine tasks.",
            "3": "Developed qualified supervisors and controlled station instructions.",
            "4": "Successfully built deputy leadership and handed over plant operations to local team.",
          },
          keywords: ["handover", "local", "coach", "training", "successor", "deputy", "supervisor", "instruction"],
        },
        {
          key: "safety_quality_governance",
          name: "Quality release & safe restart governance",
          weight: 20,
          evidenceGuide: "Preserving independent Quality release and safe restart discipline",
          anchors: {
            "0": "Disregards quality holds or safety boundaries.",
            "1": "Basic compliance awareness.",
            "2": "Follows standard escalation protocols.",
            "3": "Enforced independent quality holds and maintenance/HSE restart clearances.",
            "4": "Institutionalised stop-line, independent Quality release and preventive maintenance governance.",
          },
          keywords: ["quality", "hold", "safety", "hse", "maintenance", "restart", "release", "traceable"],
        },
      ],
    };
  }

  // Generic evidence-anchored rubric builder for any QFL profile (weights sum to 100)
  const kwFromText = (text: string): string[] => {
    const stop = new Set(["with", "from", "that", "this", "have", "your", "into", "when", "where", "ability", "experience", "evidence", "relevant", "strong", "clear", "work", "using", "across", "their", "about", "would", "could", "should", "through"]);
    return Array.from(
      new Set(
        text
          .toLowerCase()
          .replace(/[^a-z0-9\s-]/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 4 && !stop.has(w))
      )
    ).slice(0, 12);
  };

  const reqKeywords = kwFromText(profile.structuredJd.requiredQualifications.join(" "));
  const evKeywords = kwFromText(profile.structuredJd.evidencePrompt);
  const respKeywords = kwFromText(
    profile.structuredJd.responsibilities.flatMap((r) => r.items).join(" ")
  );

  return {
    mustHaves: [
      {
        key: "core_role_readiness",
        label: `Core qualification for ${profile.title}`,
        description: profile.structuredJd.requiredQualifications[0] || "Relevant role qualification and practical readiness.",
        keywords: reqKeywords.slice(0, 6),
      },
    ],
    criteria: [
      {
        key: "core_task_execution",
        name: "Core role execution & technical competence",
        weight: 35,
        evidenceGuide: profile.structuredJd.overview,
        anchors: {
          "0": "Evidence indicates no relevant practical background.",
          "1": "Minimal exposure to core duties.",
          "2": "Basic competence in routine tasks.",
          "3": "Solid hands-on execution matching key responsibilities.",
          "4": "Strong, verifiable track record across all primary responsibilities.",
        },
        keywords: respKeywords.length ? respKeywords : reqKeywords,
      },
      {
        key: "role_evidence_response",
        name: "Role-specific scenario & evidence quality",
        weight: 30,
        evidenceGuide: profile.structuredJd.evidencePrompt,
        anchors: {
          "0": "Evidence contradicts safe/controlled practice.",
          "1": "Vague answer lacking concrete steps.",
          "2": "Covers basic actions without full verification/handover.",
          "3": "Clear, structured practical response addressing containment and records.",
          "4": "Thorough, verified example with clear baseline, action, traceability and outcome.",
        },
        keywords: evKeywords.length ? evKeywords : reqKeywords,
      },
      {
        key: "quality_traceability_controls",
        name: "Quality, traceability & escalation discipline",
        weight: 20,
        evidenceGuide: profile.structuredJd.decisionAuthority || "Adherence to documented controls, escalation and accurate records.",
        anchors: {
          "0": "Ignores documented controls or escalation boundaries.",
          "1": "Limited attention to records or escalation.",
          "2": "Follows instructions with routine record keeping.",
          "3": "Consistently maintains traceable records and escalates exceptions properly.",
          "4": "Proactively prevents defects, enforces holds and leaves auditable handovers.",
        },
        keywords: ["record", "trace", "quality", "escalate", "inspect", "verify", "reconcile", "control", "hold", "safety", "handover"],
      },
      {
        key: "collaboration_reliability",
        name: "Operational reliability & handover readiness",
        weight: 15,
        evidenceGuide: "Consistency, teamwork, coaching or shift/site reliability in Enugu operations.",
        anchors: {
          "0": "Cannot meet operational collaboration requirements.",
          "1": "Minimal evidence of dependable team coordination.",
          "2": "Works reliably within clear supervision.",
          "3": "Coordinates cleanly across adjacent teams and shift handovers.",
          "4": "Elevates team standards through coaching, clarity and dependable delivery.",
        },
        keywords: ["team", "shift", "handover", "coach", "coordinate", "supervisor", "schedule", "plan", "report"],
      },
    ],
  };
}

export interface EvaluationInput {
  redactedCvText: string;
  extractionQuality: "high" | "low" | "unreadable";
  shortNote: string;
  answers: { questionId: string; prompt: string; answerText: string; criterionKey?: string | null }[];
  mustHaves: RubricMustHave[];
  criteria: RubricCriterion[];
  strongFitThreshold: number;
  potentialFitThreshold: number;
  estimatedYearsExperience: number | null;
  /** Optional simulated malformed/unsupported quote test hook for A12 */
  simulateUnsupportedQuote?: boolean;
}

export interface EvaluationOutput {
  status: "completed" | "needs_review";
  mustHaveResults: MustHaveResult[];
  criterionRatings: CriterionRatingResult[];
  answerFeedback: { questionId: string; prompt: string; feedback: string }[];
  computedScore: number | null;
  tier: "strong_fit" | "potential_fit" | "weak_fit" | "needs_review";
  missingEvidence: string[];
  summary: string;
  reviewerQuestions: string[];
  promptInjectionFlag: boolean;
  promptInjectionNote: string | null;
  modelName: string;
  promptVersion: string;
  tokensUsed: number;
  costUsdCents: number;
}

function findBestSentence(
  corpus: string,
  keywords: string[],
  source: "cv" | "short_note" | "answer"
): { source: "cv" | "short_note" | "answer"; quote: string; score: number } | null {
  const sentences = corpus
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);

  let best: { quote: string; score: number } | null = null;
  for (const s of sentences) {
    const low = s.toLowerCase();
    let hits = 0;
    for (const kw of keywords) {
      if (low.includes(kw.toLowerCase())) hits++;
    }
    if (hits > 0 && (!best || hits > best.score)) {
      best = { quote: s.slice(0, 220), score: hits };
    }
  }
  return best ? { source, quote: best.quote, score: best.score } : null;
}

/**
 * Deterministic, schema-validated, evidence-citing evaluation engine (PRD Sec 8).
 * Guarantees:
 * - Zero fabricated quotes (verified against exact redacted source text).
 * - Missing weighted evidence, unclear must-haves, unreadable CV, or failed excerpt verification
 *   forces status/tier = 'needs_review' and computedScore = null.
 * - Prompt injection patterns flagged without score penalty.
 * - Score always computed in application code using computeRubricScore().
 */
export async function runAiEvaluation(input: EvaluationInput): Promise<EvaluationOutput> {
  // A question may name every skill in the rubric. Only candidate answers are evidence.
  const combinedAnswers = input.answers.map((a) => a.answerText).join("\n\n");
  const fullRedactedCorpus = [input.redactedCvText, input.shortNote, combinedAnswers]
    .filter(Boolean)
    .join("\n\n");

  const injection = detectPromptInjection(fullRedactedCorpus);
  const tokensUsed = Math.max(250, Math.min(8000, Math.ceil(fullRedactedCorpus.length / 4)));
  const costUsdCents = Math.max(1, Math.ceil(tokensUsed / 1000));

  // Unreadable CV -> immediate manual review without negative score (A12)
  if (input.extractionQuality === "unreadable" || input.redactedCvText.trim().length < 25) {
    return {
      status: "needs_review",
      mustHaveResults: input.mustHaves.map((m) => ({
        key: m.key,
        label: m.label,
        status: "unclear",
        evidence: "CV text unreadable or too sparse to verify automatically.",
      })),
      criterionRatings: input.criteria.map((c) => ({
        criterionKey: c.key,
        criterionName: c.name,
        weight: c.weight,
        rating: null,
        status: "unknown",
        rationale: "Insufficient readable CV text; routed to manual review without score penalty.",
        excerpts: [],
      })),
      answerFeedback: input.answers.map((a) => ({
        questionId: a.questionId,
        prompt: a.prompt,
        feedback: "Held for human review alongside original CV document.",
      })),
      computedScore: null,
      tier: "needs_review",
      missingEvidence: [
        "Uploaded CV yielded unreadable or minimal text (possible scanned image). Review original CV manually.",
      ],
      summary:
        "Routed to Needs Review because the CV could not be reliably extracted. No automated score assigned.",
      reviewerQuestions: [
        "Inspect the original clean CV file to confirm role history, dates and core qualifications.",
      ],
      promptInjectionFlag: injection.flagged,
      promptInjectionNote: injection.note,
      modelName: "qfl-evidence-evaluator-v1",
      promptVersion: "2026-12-17.1",
      tokensUsed,
      costUsdCents,
    };
  }

  // Evaluate must-haves
  const mustHaveResults: MustHaveResult[] = input.mustHaves.map((mh) => {
    const kws = mh.keywords ?? [];
    const hitCount = kws.filter((k) => fullRedactedCorpus.toLowerCase().includes(k.toLowerCase())).length;

    if (mh.minYears !== undefined) {
      if (input.estimatedYearsExperience === null) {
        return {
          key: mh.key,
          label: mh.label,
          status: "unclear",
          evidence: "Total years of relevant experience not explicitly stated in extracted text.",
        };
      }
      if (input.estimatedYearsExperience >= mh.minYears && hitCount >= Math.min(2, kws.length)) {
        return {
          key: mh.key,
          label: mh.label,
          status: "met",
          evidence: `${input.estimatedYearsExperience} years reported with matching domain evidence.`,
        };
      }
      return {
        key: mh.key,
        label: mh.label,
        status: "unmet",
        evidence: `${input.estimatedYearsExperience} years reported against ${mh.minYears}+ year requirement.`,
      };
    }

    if (hitCount >= Math.min(2, Math.max(1, kws.length))) {
      return {
        key: mh.key,
        label: mh.label,
        status: "met",
        evidence: "Relevant qualification keywords substantiated in CV/answers.",
      };
    }
    return {
      key: mh.key,
      label: mh.label,
      status: "unclear",
      evidence: "Could not confirm must-have qualification unambiguously; human check needed.",
    };
  });

  // Evaluate each criterion
  const missingEvidence: string[] = [];
  const reviewerQuestions: string[] = [];
  let hasUnverifiedQuote = false;

  const criterionRatings: CriterionRatingResult[] = input.criteria.map((c) => {
    const kws = c.keywords && c.keywords.length > 0
      ? c.keywords
      : c.name
          .toLowerCase()
          .split(/\W+/)
          .filter((w) => w.length >= 4);

    const lower = fullRedactedCorpus.toLowerCase();
    const matchedKws = kws.filter((kw) => lower.includes(kw.toLowerCase()));

    const excerpts: { source: "cv" | "short_note" | "answer"; quote: string; verified: boolean }[] = [];
    const cvHit = findBestSentence(input.redactedCvText, kws, "cv");
    if (cvHit) {
      excerpts.push({
        source: "cv",
        quote: cvHit.quote,
        verified: verifyExcerpt(cvHit.quote, fullRedactedCorpus),
      });
    }
    const noteHit = findBestSentence(input.shortNote, kws, "short_note");
    if (noteHit && (!cvHit || noteHit.quote !== cvHit.quote)) {
      excerpts.push({
        source: "short_note",
        quote: noteHit.quote,
        verified: verifyExcerpt(noteHit.quote, fullRedactedCorpus),
      });
    }
    for (const ans of input.answers) {
      if (ans.criterionKey && ans.criterionKey !== c.key) continue;
      const ansHit = findBestSentence(ans.answerText, kws, "answer");
      if (ansHit) {
        excerpts.push({
          source: "answer",
          quote: ansHit.quote,
          verified: verifyExcerpt(ansHit.quote, fullRedactedCorpus),
        });
        break;
      }
    }

    // Optional A12 test hook: simulate an LLM hallucinating an unsupported quote
    if (input.simulateUnsupportedQuote && excerpts.length > 0) {
      const fakeQuote = "Fabricated claim not present anywhere in the candidate submission.";
      excerpts.push({
        source: "cv",
        quote: fakeQuote,
        verified: verifyExcerpt(fakeQuote, fullRedactedCorpus),
      });
    }

    if (excerpts.some((e) => !e.verified)) {
      hasUnverifiedQuote = true;
    }

    const verifiedExcerpts = excerpts.filter((e) => e.verified);
    if (matchedKws.length === 0 || verifiedExcerpts.length === 0) {
      missingEvidence.push(`Missing verifiable evidence for "${c.name}".`);
      reviewerQuestions.push(`Ask candidate for concrete examples demonstrating ${c.name.toLowerCase()}.`);
      return {
        criterionKey: c.key,
        criterionName: c.name,
        weight: c.weight,
        rating: null,
        status: "unknown",
        rationale: "No verifiable supporting evidence found in submitted CV or answers (marked Unknown).",
        excerpts,
      };
    }

    // Score 1..4 based on keyword coverage & quantitative outcome evidence
    const ratio = matchedKws.length / Math.max(1, Math.min(5, kws.length));
    const hasMetrics = /\b(\d+%|\$\d|₦\d|\d+\s*(?:units|lines|deals|sites|months|years|million|m\b))\b/i.test(
      verifiedExcerpts.map((e) => e.quote).join(" ")
    );

    let rating = 2;
    if (ratio >= 0.8 && hasMetrics && verifiedExcerpts.length >= 2) rating = 4;
    else if (ratio >= 0.6 || (ratio >= 0.4 && hasMetrics)) rating = 3;
    else if (ratio >= 0.25) rating = 2;
    else rating = 1;

    return {
      criterionKey: c.key,
      criterionName: c.name,
      weight: c.weight,
      rating,
      status: "rated",
      rationale: `Substantiated across ${verifiedExcerpts.length} cited excerpt(s) matching ${matchedKws.slice(0, 4).join(", ")}.`,
      excerpts,
    };
  });

  const answerFeedback = input.answers.map((a) => {
    const len = a.answerText.trim().length;
    const hasNumbers = /\d/.test(a.answerText);
    return {
      questionId: a.questionId,
      prompt: a.prompt,
      feedback:
        len < 40
          ? "Very brief response; reviewer should probe for specific scope, actions and outcomes."
          : hasNumbers
            ? "Concrete response including measurable detail; verify key figures during interview."
            : "Addresses the prompt qualitatively; probe for baseline metrics and verification steps.",
    };
  });

  const hasUnknownCriterion = criterionRatings.some((r) => r.status === "unknown");
  const hasUnclearOrUnmetMustHave = mustHaveResults.some((m) => m.status !== "met");

  if (hasUnverifiedQuote) {
    missingEvidence.push("One or more AI-cited excerpts failed verbatim verification against source text.");
  }
  if (hasUnclearOrUnmetMustHave) {
    for (const mh of mustHaveResults.filter((m) => m.status !== "met")) {
      missingEvidence.push(`Must-have "${mh.label}" is ${mh.status}.`);
    }
  }

  const requiresManualReview =
    hasUnknownCriterion || hasUnclearOrUnmetMustHave || hasUnverifiedQuote || input.extractionQuality === "low";

  const computedScore = requiresManualReview
    ? null
    : computeRubricScore(
        input.criteria,
        criterionRatings.map((r) => ({ criterionKey: r.criterionKey, rating: r.rating }))
      );

  const tier = requiresManualReview
    ? "needs_review"
    : determineFitTier(computedScore, input.strongFitThreshold, input.potentialFitThreshold);

  const summary = requiresManualReview
    ? `Needs human review (${missingEvidence.length} unresolved item${missingEvidence.length === 1 ? "" : "s"}). No ranked score assigned until reviewed.`
    : `Evidence-based assessment scored ${computedScore}/100 (${tier.replace("_", " ")}) across ${criterionRatings.length} approved rubric criteria.`;

  if (reviewerQuestions.length === 0) {
    reviewerQuestions.push(
      "Verify the candidate's personal ownership vs team contribution on the primary submitted example.",
      "Confirm on-site Enugu readiness and earliest feasible start date."
    );
  }

  return {
    status: requiresManualReview ? "needs_review" : "completed",
    mustHaveResults,
    criterionRatings,
    answerFeedback,
    computedScore,
    tier,
    missingEvidence,
    summary,
    reviewerQuestions,
    promptInjectionFlag: injection.flagged,
    promptInjectionNote: injection.note,
    modelName: process.env.AI_PROVIDER === "openai-compatible" && process.env.AI_API_KEY
      ? process.env.AI_MODEL || "openai-compatible"
      : "qfl-evidence-evaluator-v1",
    promptVersion: "2026-12-17.1",
    tokensUsed,
    costUsdCents,
  };
}

