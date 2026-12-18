# Design and build the Quantum Forge Labs Careers emails

Work in this Next.js and TypeScript repository as an email designer, UX writer and engineer. Build a complete family of transactional emails for Quantum Forge Labs (QFL) Careers in Enugu, Nigeria. In the first few seconds on a phone, the reader should understand what happened, which role or request it concerns, and what to do next. Deliver working templates, finished copy and a local gallery where I can inspect every state.

## Start with the site

Read `src/app/globals.css`, `src/app/careers.css`, the public header and footer, the hiring process and receipt pages, and `src/lib/email.ts`. Trace every email producer, including the admin login route, `stepup-service.ts` and `security-events-service.ts`. Check the current stage definitions, privacy and reference flows, and tests. Record which messages are sent today, which are only defined and which you are adding as previews. Keep existing delivery rules intact.

## Make the design recognisably QFL

Aim for the precision of the site's electronics photography and the warmth of a personal letter from a recruiter. Build the first three examples together — an application receipt, an interview invitation and a rejection. They should clearly belong to the same company even with the logo hidden, while giving each reader a different experience.

- In light mode, set a white, left-aligned letter on pale grey `#f6f7f7`. Place the actual dark `public/brand/lockup.png` on white with generous clear space and meaningful alt text. Use graphite `#101214`, fine `#d9dcde` rules and a short orange `#ff651f` line beside a small monospaced section label, echoing the homepage. Use dark text on orange buttons and underlined deep orange `#aa3500` text links.
- **In device dark mode, the full QFL logo must be white** (`#ffffff` symbol and lettering) on a graphite masthead in every email, including tests. Create a transparent white PNG from the supplied lockup, preserving its proportions and edges. Declare light and dark colour schemes and use `prefers-color-scheme: dark` to switch the artwork and surrounding colours. Avoid relying on CSS filters. For clients that strip theme rules or force colour inversion, use a fallback white lockup with a graphite backing baked into the header image so the mark retains contrast. Display only one logo at a time. Keep the rest of the dark theme legible, including links, buttons and the test notice.
- Use one strong 28–32 px headline, 16 px body copy, comfortable line spacing and generous margins. Match Geist and Geist Mono with email-safe fallbacks. Keep corners nearly square. Avoid decorative banners, gradients, shadows, emoji, pill badges and stacks of cards.
- Give each email one visual focus. Make the reference easy to copy on receipts, the appointment details easy to scan on invitations and the six digits impossible to miss on verification emails. Let a rejection read like a short, thoughtful letter. Give operational alerts a compact list of labelled facts.
- Use at most one primary action. If the intended action is to reply, say so plainly. Skip buttons where no action is needed. Sign off with the responsible team. For candidate emails, include a quiet footer with Enugu, Nigeria and relevant support or privacy links.

## Cover every message

Write a specific subject, complementary inbox preheader, responsive HTML and equivalent plain text for every entry. Use natural Nigerian/British English. Use West Africa Time (WAT) for scheduled times. Preserve recruiter-written text, line breaks and approved timelines. Omit missing optional content cleanly.

| Template | What the reader needs |
| --- | --- |
| `application_received` | Confirm the role, official reference, next steps and how to request a correction. Show examples with and without an approved timeline. |
| `interest_registered` | Explain that the proposed POS role depends on funding and approval. Keep the interest reference distinct from a full application. |
| `duplicate_receipt` | Reassure the reader their existing submission is on file. Give the original reference and correction route. Cover both intake types. |
| `shortlist_update` | Present the recruiter’s update and next step without promising an interview. |
| `interview_invite` | Highlight supplied date, WAT time, venue or joining instructions and how to confirm by reply. Support the existing free-text message. |
| `rejection_notice` | State the decision early and kindly. Thank the candidate for their time. Leave out internal reasons, scores and promotional calls to action. |
| `pos_funded_invite` | Explain that recruitment has opened and a separate application is required. Use “Review role and apply” with the supplied invitation URL. |
| `reference_request` | Address the referee. Explain permission, confidentiality, deadline and the option to decline through the same single-use link. |
| `privacy_verification` | Cover access, correction, withdrawal, deletion and human review. Explain the separate confirmation step and what to do if the request was unexpected. |
| `staff_invite` | Show the workspace role, sign-in action and any supplied setup instructions. |
| `admin_mfa_code` and `aegis_stepup_otp` | Distinguish sign-in from elevated access. Keep the code selectable as one six-digit string. Show five-minute expiry, single-use guidance and appropriate unexpected-request advice. Preserve session binding for step-up. |
| `worker_alert` and `aegis_security_alert` | Separate pipeline failures from security incidents. Surface the relevant operation or event ID, safe diagnostic details and the correct dashboard link. |

Add **preview-only** templates for the remaining application stages — offer, hired, declined and withdrawn. Distinguish a candidate declining an offer from QFL declining an application. Use approved details only. Also show a practical assessment invitation, an interview reschedule and a cancellation as preview variants. Never fabricate offer terms, start dates, deadlines, tracking pages or booking links. Keep proposed roles ineligible for offer and hire.

For a voice reference, try “We’ve received your application” followed by “Hello Adaeze, thank you for applying for the Field Service Engineer role at Quantum Forge Labs. Keep your reference handy if you need to update your application.” Show `QFL-APP-7KDM-4XPT` on its own line, then explain what happens next.

## Include test emails

1. Create a standalone branded delivery check with subject “[TEST] QFL Careers email delivery check”. Show the environment, render time in WAT, template version, sample reference, typography and a harmless sample button. Explain that no application or hiring decision was created.
2. Generate a test edition of **every** template and variant through the same renderer. Prefix subjects with `[TEST]` and put “Test email — sample data only. No action required.” prominently in both bodies. Use fictional names, reserved test addresses, dummy codes and inert links. Keep the original layout visible.
3. Provide one documented local command that generates the gallery, standalone HTML and plain-text files and test messages in the local mail sink. Show normal and test editions side by side or with a toggle. Include desktop and mobile views, subjects and preheaders. Follow the device theme by default and add light and dark preview controls. Keep output private and outside public routes. Force local-only delivery even if a Resend key is present. Never contact real recipients or change application records.

## Implementation and checks

Use shared, versioned rendering components with per-message content. Preserve template IDs, existing inputs, reply-to settings, recruiter preview and confirmation, suppression, outbox retries and idempotency. Keep automatic receipts working. Never trigger new sends from stage changes or AI evaluations. Treat delivery statuses such as bounced and failed as internal records.

Use a fluid single column up to 600 px wide, presentation tables, inline critical CSS, accessible headings and 44 px minimum tap targets. Use absolute trusted URLs and live text. Keep emails usable with images off, dark mode and long names or links. Escape dynamic content, validate link destinations and reject unresolved placeholders. Keep secrets out of subjects, preheaders, logs, metadata and staff previews. Preserve the original signed links in recipient emails.

Add automated checks for every template, including missing optional data, long and multiline text, special characters, HTML escaping, link integrity, text parity, token masking and test isolation. Run `pnpm typecheck`, `pnpm test` and `pnpm build`. Inspect the gallery in both themes at 320, 390 and 600 px. Verify the white logo in device dark mode, including the test editions. Check forced colour inversion and disabled theme styles for invisible or duplicate logos. Check Gmail, Outlook and Apple Mail where available. Report what you actually verified, any gaps, the gallery location and the exact command to reproduce the previews.
