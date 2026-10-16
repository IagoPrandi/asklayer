# Expert pre-registration landing

Implements `PRD-Landing-Pre-Cadastro-Especialistas.md` using Fastify, PostgreSQL, TypeScript and esbuild. The page, metadata and registration confirmation omit launch dates and announcements. The landing uses its own brown/white/beige/brand-green styles (`#40854F` primary actions, `#4B965B` hover, black button text, `#30653C` links/focus/form borders); Mini App and identity checkout styles are unchanged.

The current landing layout uses [Anthropic](https://www.anthropic.com) as the user-requested composition reference: a paper-colored base, strong system sans-serif headlines, local Georgia for editorial text, balanced hero columns and full-width lists. The hero has the headline on the left and the introduction and CTA on the right. The explanatory panel was removed at the user's request. Audience, privacy/attribution and FAQ sections use a heading column plus a wider content column reaching the container's right edge. All sections stack on mobile, with headline, introduction and CTA in sequence. No Anthropic branding, copy, product claims or image assets are included.

## Run and ingress

Run `npm run build`, apply `npm run db:migrate` with the migration owner's database credential, configure the `EXPERT_LANDING_*` settings in `.env.example`, then run `npm run start:experts`. `npm run dev:experts` builds browser assets and runs the dedicated development server. Open `/experts` on the configured origin. Assets are self-hosted; no tracking providers, external fonts, wallets or Telegram connection are used.

The dedicated server defaults to port 3001 and registers only `/experts`, `/experts/privacy`, the landing's self-hosted assets, `POST /public/expert-pre-registrations` and `POST /public/expert-landing-events`. It does not register the backend API, MCP, webhook or checkout. Point a dedicated HTTPS ingress at this port. Preserve the existing live-test webhook allowlist. Forward requests without rewriting the browser Origin; only same-origin POSTs are accepted. OPTIONS/CORS, public record reads and search are intentionally unavailable. The app does not trust forwarding headers; a reverse proxy must provide additional edge limits because the application sees the proxy IP and shares its rate bucket. Multiple application instances share PostgreSQL rate buckets.

Use a separate database login for the public server. Provision its password privately; never commit credentials. As database owner, grant the following to an existing role named `askhuman_landing` (adapt the role name to your deployment):

```sql
GRANT USAGE ON SCHEMA public TO askhuman_landing;
GRANT INSERT ON expert_pre_registrations TO askhuman_landing;
GRANT SELECT (id,email,status) ON expert_pre_registrations TO askhuman_landing;
-- FOR KEY SHARE during concurrent email deduplication requires UPDATE privilege.
-- Grant it only on the immutable id column, never on status/profile/consent.
GRANT UPDATE (id) ON expert_pre_registrations TO askhuman_landing;
GRANT SELECT, INSERT ON expert_pre_registration_requests TO askhuman_landing;
GRANT SELECT, INSERT, UPDATE ON expert_landing_rate_limits, expert_landing_metrics TO askhuman_landing;
```

Do not grant that role rights on `experts`, reviews, private consultation tables or deletion. Assign authorized operators a separate credential with access to pre-registrations and review records. Protect database/network access and decision files; private fields are not printed in HTTP or CLI logs. Review and deletion operations have no public HTTP route.

## Publication requirements

The enablement gate requires a real HTTPS Privacy Notice URL/version, approved support email, retention in days (1–730), named review owner, origin, and at least 32 random characters for the rate-limit HMAC secret. `EXPERT_LANDING_CLAIMS_REVIEWED=true` is an operator attestation after documenting the PRD section 7 evidence; setting it is not an audit. Do not set it as a workaround.

The same-origin notice now describes collection, use, operators, retention, corrections/removal with ownership verification, private contact, no transfer of ownership and no training by AskHuman. Participation terms must cover inference, delivery to external agents, attribution by alias and limits of external traceability. Review the complete content pipeline and provider terms/settings before publishing the training claim. Creating the notice does not supply legal approval, a production domain or a provider audit. The product owner must confirm production retention and provider practices before publication. The approved support address is use.askhuman@gmail.com.

## Review, retention and removal

Every row starts `pending_review`. The operations CLI reads a private JSON decision file with `id`, `status`, `reviewer`, `justification`, `evaluated`, `validated`. Use `npm run experts:operate -- review <absolute-private-file>` with `EXPERT_LANDING_OPERATOR_DATABASE_URL`. Allowed decisions are `in_review`, `needs_information`, `approved`, `rejected`. Approval requires both booleans true; database constraints and a trigger also require a recorded review. The credential is the authorization boundary; the reviewer identifier records the responsible authorized person. Keep decision files outside the repository. No automated messages, approvals or active expert accounts are created.

The named review owner must monitor all states, obtain necessary evidence privately and document each decision. Admission is separate from onboarding. No experience range or LinkedIn URL verifies a credential or rejects a person automatically.

Copy version `experts-2026-10-13-academic` includes professionals, researchers, educators and academics. The experience range can include professional practice, academic study, teaching or research in the chosen field; overlapping years count once. Earlier copy versions described professional experience only, so operators should interpret each record using its stored copy version. This does not verify degrees or credentials or guarantee demand in academic fields; review includes the relevant professional or academic background.

Version `experts-2026-11-20-open-areas` introduced an earlier dated campaign and accepts any field of expertise. Suggested areas come from `src/expert-landing/areas.ts`; Other captures unlisted fields. Migration 015 expands the database constraint without rewriting historical codes or applications; legacy codes remain accepted for saved forms/retries but are no longer offered in the selector. This pre-registration catalog does not change active-expert routing or certification. Apply migrations 015 and 016 before running the current server. Rollback refuses to narrow the catalog if records in the new areas exist, rather than silently reclassifying them.

The Knowledge has value section uses two infinite horizontal marquee rows moving in opposite directions. Each row repeats all 15 area names with identical loop copies; the second sequence starts at a different area. Area type is 20 px on desktop and 18 px on mobile, with no pause/resume control. Every field of expertise is welcome appears above. At the user's explicit request, both rows keep moving even with the system reduced-motion preference; a hidden unique list exposes the examples once to assistive technology. No profession names or financial ticker graphics are used.

Current form version `experts-2026-11-20-search-areas` replaces the native area selector with a keyboard-accessible searchable combobox. Search filters suggested areas; an unmatched query offers Other and selecting it reveals the required custom-area field, prefilled with that query. Arbitrary search text is not submitted as a selected catalog code. The new experience options are Less than 5 years, 5–10 years, 11–20 years and More than 20 years. Migration 016 adds `under_5` and `5_10`, preserving old stored ranges/retry payloads; do not reinterpret or rewrite those historical ranges as the new ones. The compact experience help stays on one line.

`expires_at` is computed on the server at insertion, using the configured policy retention. Schedule `npm run experts:operate -- prune` at least daily under the operator role; monitor nonzero exit codes. It deletes expired registrations, their idempotency keys and review evidence, expired rate buckets and aggregate metrics older than 365 days. Run once before enabling capture. The HTTP process never deletes records. Coordinate backup expiration with the policy; the CLI cannot remove provider backups. Verified requests for earlier removal use the private support channel and an operator's parameterized deletion by UUID; linked records cascade. Duplicate submissions do not extend retention or update profile/consent. Changing the secret invalidates stored payload HMACs; retain the secret for the configured retention window or coordinate rotation without encouraging retries with changed payloads.

## Measurement

The optional phone field is stored privately through migration 017. Its label is Phone number (optional, for future verification and updates), with no helper below the input. Email and phone inputs remain aligned when the longer label wraps. Full name occupies a complete row; email and phone share the next row on desktop and stack on mobile. Empty or omitted phones remain valid; provided numbers accept 7–15 digits and common international formatting, up to 40 characters. Legacy retry hashes remain compatible when phone is empty. Include optional phone collection in the real Privacy Notice before publishing. The guarded downgrade refuses to discard provided numbers.

Only allowlisted `utm_source` values (`direct`, `linkedin`, `telegram`, `community`, `referral`) are retained. Unknown sources map explicitly to `direct`; no arbitrary query strings, advertising IDs or contact data enter storage or events. Only source is retained from campaigns. Metrics are daily aggregate counters, with copy version and outcome (`ok`, `validation`, `rate_limit`, `persistence`), without visitor identifiers.

`landing_view` counts successful page requests including reloads, rather than unique visitors. CTA and first form input are measured by the browser; their failures are reported in the browser console and do not invalidate a persisted registration. Attempts/errors are server metrics; success is inserted in the registration transaction only for a new row. Retries, existing emails and new keys for existing emails never count as new conversions. Report daily new registrations / page views for the same UTC database day and source; this request-based ratio is not a unique-person conversion rate. Qualification uses authorized aggregate queries over specialty/experience, never a public listing. No percentage target is asserted.

## Verification

`test/expert-landing.integration.test.ts` uses an isolated database selected by `LANDING_TEST_DATABASE_URL`, whose name must end in `_test`. It applies migrations and truncates only landing tables. Run `npm run build:experts` before the test. Server tests cover strict validation, real persistence, consent, concurrent retries, duplicate email protection, DB failure without success, rate limiting, restricted public routes and guarded approval. Browser QA must additionally cover 320 px through desktop, 200% zoom, keyboard, loading, timeout/retry and cold mobile loading. Screenshots and measured results belong in WORKLOG; do not infer a passed browser check from markup alone.

For local review before publication evidence is available, set `LANDING_TEST_DATABASE_URL` to an isolated test database and run `npm run preview:experts`. This loopback-only fixture uses the local notice, the approved support address and one-day QA retention; it never reads the production database credential, enables publication or alters active expert registrations. Open `http://localhost:3001/experts`. Never expose this fixture through a public tunnel.

With that fixture running, use the repository's official Playwright container:

```powershell
docker run --rm --ipc=host -v "${PWD}:/work" -w /tmp mcr.microsoft.com/playwright:v1.60.0-noble bash -lc 'mkdir -p /tmp/landing-qa && cd /tmp/landing-qa && npm install --no-audit --no-fund playwright@1.60.0 && cp /work/scripts/verify-expert-landing.mjs ./verify.mjs && node verify.mjs'
```

Chromium maps localhost to the Windows host for transport; loopback security remains enabled. The Node request used to simulate a committed-but-lost response maps the transport hostname separately while retaining the original Origin. Artifacts are written to `output/playwright/expert-landing`. The harness creates fictional test pre-registrations; do not run it against production. It covers seven widths, 200% zoom, field focus, preservation, conditional Other, consent, rate limiting, loading, real timeout and a saved response lost before an idempotent retry. Cold mobile measurement disables cache and simulates 150 ms RTT / 1.6 Mbps down / 750 Kbps up. This is a controlled local measurement, not a production network benchmark.

## Brand assets

The AskHuman brand SVGs live in `src/expert-landing/brand/`: `askhuman-wordmark.svg` (name only, header), `askhuman-logo.svg` (AH monogram above the name, footer) and `askhuman-monogram.svg` (master monogram, not served). `npm run build:experts` copies the two page logos to `dist/expert-landing/assets/`, where `/experts/assets/` serves them as `image/svg+xml`. The landing CSP allows same-origin images only (`img-src 'self'`).

The landing support contact approved by the user is `use.askhuman@gmail.com`, configured through `EXPERT_LANDING_SUPPORT_EMAIL` and used by the local preview.

## Initial-phase FAQ

The FAQ follows the product owner’s October 15, 2026 clarification: registration and membership are free; the initial benefit is targeted professional visibility and client opportunities. Paid answers come later, with opportunities dependent on demand and specialty. Telegram is the messaging channel in this initial phase; WhatsApp is planned. Application review includes public-source, identity and KYC checks, and answers pass through validation before delivery to requesting AI agents. The FAQ states that expert knowledge belongs to its authors, is not used by AskHuman for AI training and is not sold to third parties. It does not claim validation eliminates all errors or that these operational checks are implemented by the landing form itself.


## Privacy Notice page

`GET /experts/privacy` renders `src/expert-landing/privacy.ts` without database access or browser scripts. The consent and footer links open it in a new tab to preserve entered form values. It reuses the landing brand assets, colors and CSS, with a section index, responsive reading column and privacy contact. The route inherits the landing security headers and does not increment conversion metrics.

The user identified AskHuman as the responsible party. The notice covers mandatory and optional form data, public-source application review, purposes and processing grounds, consent withdrawal, limited access/sharing, knowledge ownership, no sale/no AI training by AskHuman, retention, aggregate measurement, security and data rights. It distinguishes later identity/KYC and consultation processing from this form. Rights wording was checked against [ANPD guidance](https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados/direito-dos-titulares) and the [LGPD](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm). This does not assert audited provider practices or unconditional international compliance.

Set `EXPERT_LANDING_PRIVACY_URL` to the configured origin plus `/experts/privacy` and set a reviewed `EXPERT_LANDING_PRIVACY_VERSION`. External policy URLs are rejected so the recorded notice version refers to the page visitors actually read. The notice renders `EXPERT_LANDING_RETENTION_DAYS`, matching the insertion expiry, and explains scheduled deletion and backup limits. Confirm the production period, providers, safeguards and deletion schedule before enabling capture; the one-day loopback preview value is QA configuration, not a production retention decision. Change the notice version whenever its processing terms or retention change. Existing publication attestations remain required.

`npx vitest run test/expert-privacy.test.ts` checks availability without database access, security headers, no query-data reflection, escaped dynamic text, configured retention and same-origin notice binding. Database integration tests also expect the internal consent link.

## Hosting readiness audit - October 15, 2026

The product owner identifies this publication as non-commercial. Plan for Vercel Hobby and Neon Free within their included quotas. Vercel restricts Hobby to personal, non-commercial use; reassess the plan if the project's use changes. Neon's current direct pricing page lists 100 CU-hours monthly and 1 GB storage per Free project, with scale-to-zero after five inactive minutes. These are provider limits, not measured capacity for this application; confirm the actual plan offered if provisioning through Vercel Marketplace.

Sources: [Vercel fair use](https://vercel.com/docs/limits/fair-use-guidelines), [Neon pricing](https://neon.com/pricing), [Vercel Fastify support](https://vercel.com/docs/frameworks/backend/fastify), [Neon Vercel integration](https://neon.com/docs/guides/vercel-managed-integration).

Available guidance includes the globally enabled Vercel plugin (bootstrap, CLI, deployments, storage, Marketplace, environment variables and domains), local `.claude/skills/vercel-deploy`, and local release configuration guidance. A Neon plugin was found in the plugin directory and suggested; its installation and account connection have not been confirmed. No additional standalone Vercel skills are needed alongside the plugin.

Following the [official agent setup guide](https://vercel.com/get-started.md), the active global Vercel CLI was upgraded to 64.3.1. The shared official MCP endpoint, `https://mcp.vercel.com`, was added under `mcp_servers.vercel` in `C:/Users/iagoo/.codex/config.toml`, with `default_tools_approval_mode = "writes"`. OAuth succeeded. A fresh Codex app-server session discovered the server without a tools error and successfully called `search_vercel_documentation` and authenticated `list_teams`, which returned the owner's existing personal team. This check used no model turn and performed no Vercel mutation. The pre-existing connector had returned an empty team list and a scoped integrations 403; do not confuse that connector state with the newly verified direct MCP connection.

The CLI device login was subsequently completed. `vercel whoami --non-interactive` verified the authenticated user as `iagooliveira2478-6571`. Global agent setup does not create or link a project. No project is linked in this checkout yet.

The owner requested that the custom domain be handled last. Deployment order: finish Vercel project configuration, provision Neon and its restricted roles, adapt and verify the landing on a Vercel-provided URL, then handle domain purchase/verification, project assignment and DNS/HTTPS. Use the actual Vercel URL as the configured origin and privacy URL during verification; change both together when attaching the custom domain. Domain purchase and DNS access do not block the preceding setup or preview work.

Implementation needed before hosting this landing:

- Configure an explicit landing-only Vercel entrypoint and build output. The existing root `src/server.ts` belongs to the private application; automatic Fastify discovery must not expose it. The dedicated landing currently starts from `src/expert-landing/server.ts` and serves `/experts`; decide the root-domain routing explicitly.
- Keep the landing page, privacy page, assets and public POST endpoints on the configured origin. The current page is server-rendered and writes page-view metrics to PostgreSQL; a static-only upload would not preserve current behavior.
- Provision an isolated Neon environment, run migrations with the owner role and a direct connection, then configure separate restricted runtime and operator credentials. The current application expects `EXPERT_LANDING_DATABASE_URL`; do not use an automatically injected owner `DATABASE_URL` as the public runtime credential. Keep database credentials server-side and preserve transaction-based idempotency and locking when choosing connection pooling.
- Package self-hosted assets, verify connection lifecycle/cold starts and edge rate limits, and schedule the existing retention operation with an appropriately restricted operator credential. Verify with synthetic records in an isolated preview database before enabling real capture.
- As the final step after preview verification, configure `aiaskhuman.com` and any chosen `www` redirect using the actual DNS values returned for the final project. A read-only registry lookup reported the domain available; availability is not a reservation. No purchase or DNS write was performed.

Owner intervention is needed for browser login/OAuth, Neon plugin installation and account authorization, domain purchase/payment and registrant verification, and DNS changes if the authoritative registrar is not accessible through the connected tools. The owner must also confirm production retention, the review owner and publication evidence before the existing enablement gate can be satisfied. The support email is already approved. Once access and those decisions are available, project configuration, code adaptation, migrations on the new isolated database, environment setup, preview deployment, verification and accessible DNS configuration can be automated within the authorized scope. Do not mark PRD milestones without explicit acceptance.
