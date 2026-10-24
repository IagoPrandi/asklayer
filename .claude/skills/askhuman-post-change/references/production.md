# Approved production releases

Read for release preparation or an expressly requested and approved production update. Apply the authorization boundary in `SKILL.md` before mutations. This is the expert-landing procedure; private backend, Telegram and Solana releases require their own deployment contracts.

## Prepare the release

1. Read current `docs/expert-landing.md`, `vercel.json`, `.vercelignore`, scripts, affected PRDs and deployment history. Consult available Vercel CLI/deployment guidance and installed CLI help for current syntax. This project requires HTTP verification; a generic skill's advice to return a URL without checking it does not establish completion here.
2. Verify account, scope and linked project read-only. Documented project: `askhuman-landing`, ID `prj_Ty4METOOXdC3jlwCdnPtXRrikBth`; public origin: `https://askhuman-landing.vercel.app`. Confirm actual linkage instead of assuming historical state is current. Do not create/relink a project during a routine update.
3. Review Git status, release diff and revision. CLI uploads can include uncommitted/untracked files; include only approved changes. Use an isolated checkout/worktree when needed. Preserve unrelated work. Commit/push/merge only within the user's Git instructions; deployment does not itself authorize those actions. Record the revision and any approved local delta.
4. Run `npm run build`, `npx tsc --noEmit`, `npm run lint`, affected tests and `git diff --check`; stop on required-check failures. Test persistence changes on an isolated `_test` database. Disclose missing browser verification for visual changes before seeking missing approval.
5. Check packaging excludes env files, credentials, private MCP/wallet files and original artwork. Keep `/programs` root-anchored so it does not exclude `src/solana/generated/programs`. Retain dedicated landing `api/index.ts`; never expose private `src/server.ts` by autodetection.
6. Inspect configuration without printing secrets. Preserve preview/production separation, restricted runtime/maintenance credentials, paired origin/privacy URL, consent version and approved retention. Do not invent publication attestations. Copy-only releases need no migrations or configuration changes.
7. For schema changes, first verify migrations and backward compatibility on the isolated preview branch. Include production effects and restore limits in approval. The documented provisioning script can modify roles/credentials: run only when necessary and authorized. Never seed production, reset roles or migrate unrelated databases as a routine release step.
8. Record the currently serving deployment/aliases as the rollback candidate. Establish whether rollback is authorized. If approval is missing, present the concrete release summary and stop before the first unapproved external write.

## Deploy, verify, promote

Use explicit environments. These are command shapes; substitute verified URLs and current scope/project options. Do not execute bare `vercel deploy` and assume preview.

1. After release authorization, run `vercel deploy --target preview` with isolated preview configuration. Wait for `READY` and verify scope, changed behavior, notice and assets. Use `vercel curl --deployment <preview-url>` or supported authenticated tooling for protected URLs. Preserve Deployment Protection.
2. Apply required, authorized schema/configuration changes in the reviewed order, keeping compatibility with the still-serving production release. Stop on failed prerequisites.
3. Stage production with `vercel deploy --prod --skip-domain`. Wait for `READY`, inspect build logs and verify the staged deployment with production configuration before changing public traffic. Never promote an error, timeout or unverified result.
4. Check `/experts?lang=en`, `/experts?lang=pt-BR`, `/experts/privacy`, changed artwork/brand assets, JS/CSS and robots. Confirm revised copy and removal of superseded visible text. Verify private `/calls` returns 404 and unauthenticated `/internal/maintenance` returns 401; interpret redirects/headers against the current application contract.
5. For capture/storage changes, verify the full flow in isolated preview, including persistence, consent/status, expiry and idempotency as relevant. Production write tests, maintenance execution and cleanup require authorization covering those effects; do not submit real applicants or trigger deletion as routine smoke checks. Visual fixtures cannot verify capture.
6. Promote the verified staged release using `vercel promote <production-deployment-url>`. Verify alias assignment; use `vercel alias set <production-deployment-url> askhuman-landing.vercel.app` only if needed for that already-approved project domain. New domain purchases, attachments and DNS changes require separate authorization; the documented custom domain remains deferred.

## Verify the public result

1. Fetch the stable public URL without authentication: `/` redirects to `/experts`; verify both languages, notice, assets, changed behavior and access boundaries. A successful build/protected URL does not prove the public alias serves the release. Inspect affected UI in an available browser.
2. Query runtime errors for the new deployment and relevant release window. Distinguish build, HTTP and runtime failures. If verification fails before promotion, stop with traffic on the previous deployment. Diagnose before a scoped retry; do not repeat uploads/promotions indefinitely.
3. If public checks fail after promotion, report the failure and stop unrelated writes. Restore the recorded deployment/aliases only within rollback authorization; otherwise present that concrete action for approval. Code rollback does not undo schema changes, registrations, counters, reports or transactions. Never perform automatic destructive database rollback.
4. Update `docs/expert-landing.md` and `WORKLOG.md` with source revision/delta, deployment ID/URL, public origin, checks/limitations and approved configuration/migration changes. Record approval context without secrets; leave milestones pending user confirmation.
5. Return the verified public URL and concise results. State when only preview exists, promotion failed or verification is incomplete. Never describe a pending/failed release as production updated.
