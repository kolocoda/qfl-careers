## README.md

* **[Medium] Unexplained deviation**: AEGIS downloads can claim weekly delivery with no dispatch.
  * Design: README.md:145 describes downloadable security reports. The source has a second, undocumented delivery state.
  * Code: src/app/api/v1/pro-admin/aegis/reports/route.ts:18–20 accepts weekly_auto from a download. src/services/aegis-service.ts:858–872 records the send time. vercel.json:21–25 schedules scans only.
  * Priority: Staff can mistake an export for successful distribution.
  * Proposed action: Code change
* **[Low] Unexplained deviation**: The feature summary points staff at a retired URL.
  * Design: README.md:142 lists /admin/aegis.
  * Code: src/app/aegis/page.tsx:11 redirects to /pro-admin/aegis, consistent with README.md:136.
  * Priority: The legacy route returns a 404.
  * Proposed action: Design correction
