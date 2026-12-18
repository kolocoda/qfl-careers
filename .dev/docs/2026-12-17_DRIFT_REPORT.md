## Public privacy form and notice

* **[High] Missing implementation**: Request-based erasure can proceed before the applicant verifies their email.
  * Design: `src/components/PrivacyRequestForm.tsx:79` promises identity verification before deletion.
  * Code: `src/services/privacy-service.ts:44–52` starts requests in pending verification. `src/app/admin/settings/page.tsx:60–72` lists all statuses. `src/components/admin/SettingsClient.tsx:531–546` allows any unfinished deletion request. `src/app/api/v1/admin/ops/route.ts:492–500` verifies the administrator, then `src/services/privacy-service.ts:134–154` looks up records by email without checking the request type and verification state.
  * Priority: An administrator could erase multiple applications without confirmation from the applicant. Require a verified deletion request in the transaction and preview the affected records before confirmation.
  * Proposed action: Code change

* **[High] Missing implementation**: No scheduled cleanup for completed applications and closed interest campaigns was found in the repository.
  * Design: `src/app/privacy/page.tsx:47` promises deletion or anonymisation after a default 12 months from final disposition or campaign closure.
  * Code: `src/db/create-admin.ts:60–61` and `src/db/seed-demo.ts:40–41` are the only matches for `retention_months_application` and `retention_months_interest`. `src/services/worker-service.ts:683–702,716–730` handles abandoned uploads and individual object purges. `src/app/api/v1/admin/ops/route.ts:492–500` is the sole application caller of the erasure service.
  * Priority: Unless a separate operational process exists, closed records can outlive the published period. Start with a dry run that lists eligible records and excludes open cases.
  * Proposed action: Code change

## README.md

* **[Medium] Missing implementation**: The saved AI conversation retention period has no expiry job in the repository.
  * Design: `README.md:92` specifies a configurable retention period of 180 days by default.
  * Code: `src/services/ai-models-service.ts:121–129` reads the value and `src/app/admin/settings/page.tsx:96` passes it to Settings. A search for `conversationRetentionDays` and `ai_conversation_retention_days` found no scheduled consumer. `src/services/intelligence-service.ts:209` handles manual soft deletion.
  * Priority: Staff may rely on a setting that does not expire their stored chats.
  * Proposed action: Code change

* **[Medium] Missing implementation**: Daily and weekly Platform Insights can be configured without a corresponding scheduled task.
  * Design: `README.md:116` describes scheduled and on-demand generation.
  * Code: `src/components/admin/AiSettingsPanel.tsx:339–344` saves the preference. The only call to `generatePlatformInsights` is in `src/app/api/v1/admin/intelligence/insights/route.ts:45`. The only schedule in `vercel.json:8–13` runs the outbox, whose handlers in `src/services/worker-service.ts:716–730` do not generate insights.
  * Priority: Teams expecting a regular report must currently trigger it themselves unless separate scheduling exists.
  * Proposed action: Code change

* **[Medium] Unexplained deviation**: The documented worker interval and endpoint differ from the bundled schedule.
  * Design: `README.md:94–100` describes an external one-minute worker call.
  * Code: `vercel.json:8–13` and `src/app/api/schedules/outbox-worker/route.ts:7–12` define a 15-minute backstop with a batch size of 30.
  * Priority: An operator relying on the bundled schedule alone could see longer delays for queued work. Document which scheduler is primary and how to confirm it is running.
  * Proposed action: Design correction

* **[Low] Unexplained deviation**: Demo reviewer CV access is documented as enabled.
  * Design: `README.md:46` describes an assigned reviewer with CV access.
  * Code: `src/db/seed-demo.ts:100,262` disables CV access on the account and assignment.
  * Priority: A tester following the demo instructions could mistake an expected restriction for a broken viewer.
  * Proposed action: Design correction

## README.md — listing controls

* **[High] Missing implementation**: Draft preview uses a public URL that excludes drafts.
  * Design: README.md:122,131 separates public listings from gated admin jobs. The requested preview must preserve that boundary.
  * Code: src/components/admin/JobsManagerClient.tsx:258–263 opens the public slug. src/services/jobs-service.ts:760–778 excludes unpublished versions.
  * Priority: Checking a draft currently requires making it public.
  * Proposed action: Code change

* **[Medium] Missing implementation**: Authoring controls omit the posting window and rubric editing.
  * Design: README.md:122,131 describes WAT windows, versioned questions and weighted rubric approval.
  * Code: src/components/admin/JobsManagerClient.tsx:96–174 approves unchanged values and appends text only. The transition route accepts opening and closing dates but the UI sends neither.
  * Priority: Staff cannot maintain a complete approved listing from Jobs.
  * Proposed action: Code change
