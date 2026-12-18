import { BATCHES_1_TO_4, type RawCatalogueProfile } from "./qfl-batches-1-4";
import { BATCHES_5_TO_7 } from "./qfl-batches-5-7";
import pdfEnrichment from "./qfl-pdf-enrichment.json";

export type { RawCatalogueProfile };

interface PdfEnrichmentEntry {
  aboutQfl?: string;
  overview?: string;
  responsibilities?: { section: string; items: string[] }[];
  decisionAuthority?: string;
  requiredQualifications?: string[];
  preferredExperience?: string[];
  evidencePrompt?: string;
  whyJoinQfl?: string;
}

const DEFAULT_ABOUT_QFL =
  "Quantum Forge Labs is building an electronics manufacturing operation in Enugu, Nigeria. Its portfolio covers LED lighting and telecom equipment, with point-of-sale devices in development. The plant is designed to connect product engineering, surface-mount technology (SMT) and assembly with local service and support.";

const enrichmentMap = pdfEnrichment as Record<string, PdfEnrichmentEntry>;

export const QFL_CATALOGUE_64: RawCatalogueProfile[] = [
  ...BATCHES_1_TO_4,
  ...BATCHES_5_TO_7,
].map((profile) => {
  const extra = enrichmentMap[profile.sourceId];
  if (!extra) {
    return {
      ...profile,
      structuredJd: {
        ...profile.structuredJd,
        aboutQfl: profile.structuredJd.aboutQfl || DEFAULT_ABOUT_QFL,
      },
    };
  }
  return {
    ...profile,
    structuredJd: {
      ...profile.structuredJd,
      aboutQfl: extra.aboutQfl || profile.structuredJd.aboutQfl || DEFAULT_ABOUT_QFL,
      overview: extra.overview || profile.structuredJd.overview,
      responsibilities:
        extra.responsibilities && extra.responsibilities.length >= 2
          ? extra.responsibilities
          : profile.structuredJd.responsibilities,
      decisionAuthority: extra.decisionAuthority || profile.structuredJd.decisionAuthority,
      requiredQualifications:
        extra.requiredQualifications && extra.requiredQualifications.length >= 2
          ? extra.requiredQualifications
          : profile.structuredJd.requiredQualifications,
      preferredExperience:
        extra.preferredExperience && extra.preferredExperience.length >= 1
          ? extra.preferredExperience
          : profile.structuredJd.preferredExperience,
      evidencePrompt: extra.evidencePrompt || profile.structuredJd.evidencePrompt,
      whyJoinQfl: extra.whyJoinQfl || profile.structuredJd.whyJoinQfl,
    },
  };
});
