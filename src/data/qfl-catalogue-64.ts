import { BATCHES_1_TO_4, type RawCatalogueProfile } from "./qfl-batches-1-4";
import { BATCHES_5_TO_7 } from "./qfl-batches-5-7";

export type { RawCatalogueProfile };

export const QFL_CATALOGUE_64: RawCatalogueProfile[] = [
  ...BATCHES_1_TO_4,
  ...BATCHES_5_TO_7,
];

