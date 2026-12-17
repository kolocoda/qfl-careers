## README.md

* **[Medium] Unexplained deviation**: The seeded reviewer has no CV access.
  * Design: README.md:33 says the assigned reviewer can view CVs.
  * Code: src/db/seed-demo.ts:100,262 disable both permissions.
  * Priority: Someone following the demo instructions could report a correctly restricted CV as a broken preview.
  * Proposed action: Design correction

## QFL_Careers_PRD.md — public presentation before redesign

* **[Medium] Missing implementation**: Later openings can disappear after hydration.
  * Design: QFL_Careers_PRD.md:152 calls for stable pagination.
  * Code: src/app/jobs/page.tsx:33 requests 50 rows, src/app/api/v1/jobs/route.ts:19 defaults to 20, and src/components/JobsBoardClient.tsx:67–80 replaces the original results without exposing the next page.
  * Priority: Candidates cannot browse all listings when more than 20 are available.
  * Proposed action: Code change
* **[Low] Unexplained deviation**: The public header uses a stock processor icon and hides About QFL when the optional site is absent.
  * Design: QFL_Careers_PRD.md:141 calls for QFL branding and independent navigation.
  * Code: src/components/PublicHeader.tsx:15–25,49–54.
  * Priority: The portal loses its brand and company introduction during standalone operation.
  * Proposed action: Code change
