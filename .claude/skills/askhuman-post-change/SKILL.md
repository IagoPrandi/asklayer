---
name: askhuman-post-change
description: Complete AskHuman changes by validating affected behavior, rebuilding assets, refreshing the running local preview and recording evidence. Use after modifying this repository or when its preview is stale. Includes production releases only when expressly requested and approved; ordinary edits and preview refreshes do not authorize deployment.
---

# AskHuman post-change procedures

Resolve project paths from the active AskHuman checkout, not the installed skill directory. Read `AGENTS.md`, `.claude/CLAUDE.md`, `WORKLOG.md`, the affected PRD and relevant component documentation. Attempt `PRD.md` first; if absent, record that fact and read the specific PRD without creating a replacement. Inspect `.claude/skills` for relevant guidance. Preserve existing user edits and unrelated untracked files.

## Validate the change

Inspect `git status --short`, the diff and `package.json` before selecting checks. For the expert landing, read `PRD-Landing-Pre-Cadastro-Especialistas.md` and `docs/expert-landing.md`. Use current scripts, not commands copied from an unrelated application.

| Changed surface | Checks and refresh |
| --- | --- |
| Landing copy or HTML | Synchronize `page.ts`, typed translation keys and Portuguese copy in `i18n.ts`, and affected PRD wording. Check types, scoped lint and existing language/privacy tests. Refresh server imports and rebuild translated browser assets. |
| Landing browser code, translations, CSS or artwork | Run `npm run build:experts`; confirm generated assets and routes. Rebuild after subsequent source edits. Inspect affected screens at mobile/desktop widths, language switching, focus, overflow and relevant states. |
| Server routes, configuration or environment | Check types and affected tests. Restart the actual serving process when imports or environment need reloading. Verify changed routes and error behavior in the intended environment. |
| Database, capture or maintenance | Read the affected integration fixture first: it can migrate and truncate tables. Use an isolated test database, never production. Verify changed persistence/retry/access boundaries. |
| Documentation or skills only | Validate links, procedures and skill metadata. No application rebuild or restart is needed unless runtime behavior also changed. |

For landing copy changes, these existing checks are a useful baseline. Execute separately and stop on nonzero exit:

```powershell
npx tsc --noEmit
npx eslint src/expert-landing
npm run build:experts
npx vitest run test/expert-landing-language.test.ts test/expert-privacy.test.ts
git diff --check
```

Broaden checks when other surfaces are affected. Production releases require the complete build. Do not add tests that merely duplicate copy. Report unavailable database/browser checks honestly; HTTP success does not prove visual correctness.

## Refresh the actual local preview

1. Identify the URL the user is viewing from available tabs, launch logs and listeners. If several known local previews are active, check each. "Update the preview" does not authorize production.
2. Determine whether the launcher reads source per request, loads modules once, watches source or serves compiled `dist`. Verify automatic reload. A plain `tsx` process keeps imported page modules in memory; rebuilding browser assets alone does not reload them. A `dist` server requires rebuilding server code too.
3. Inspect listener ownership and command line before stopping anything. On Windows, use `Get-NetTCPConnection -State Listen -LocalPort <port>` and `Get-CimInstance Win32_Process -Filter "ProcessId = <pid>"`. Confirm the process belongs to this checkout and preview. Never reuse a historical PID or terminate all Node processes.
4. Reuse the verified launcher, working directory, port and environment. Prefer normal shutdown/restart; stop only verified processes if required. Use `Start-Process -WindowStyle Hidden` for background helpers and logs under ignored `output/`. Keep loopback QA private. Inspect startup errors instead of silently switching ports, fixtures or databases.
5. Build the artifacts that launcher consumes and restart when necessary. `npm run dev:experts` watches server imports, but builds browser assets only at startup; later browser/translation/CSS edits still require an asset build. `npm run start:experts` serves compiled output. `npm run preview:experts` runs migrations and requires `LANDING_TEST_DATABASE_URL` selecting an isolated database ending in `_test`.
6. If present, ignored `output/language-preview.ts` is a visual-only launcher historically on port 3101; other temporary launchers can use different ports. Inspect the actual scripts instead of assuming that contract is permanent. This fixture intentionally returns 503 for registrations/metrics and cannot prove persistence.
7. Fetch the actual page after refresh and verify changed visible text/behavior and required assets. For the landing, check `?lang=en` and `?lang=pt-BR`, matching translations and removal of superseded visible copy. For client changes, confirm rebuilt JS/CSS is served. Check privacy when affected.
8. Reload the existing browser tab when available, preserving unsent user input. Inspect affected UI with available browser tools and local browser guidance. If no browser surface is available, provide the verified preview URL and tell the user to reload; distinguish HTTP checks from visual inspection. Do not claim a tab was refreshed unless it was.

## Production authorization

Normal completion ends with a verified local preview. Production requires an explicit production request and approval for the concrete release. A direct instruction such as "publish these changes to production" satisfies both when scope and target are clear; do not ask again for the same approval. Authorization applies to that release, not unrelated future releases.

Approval of copy/design, a milestone, commit, push, merge or this skill is not production approval. A request to document production procedures authorizes documentation only. Do not deploy remotely, migrate production or change aliases for a preview-only request.

When production is requested but approval or the target is missing, finish authorized local preparation first. Present the concrete diff/source revision, validation, target and material schema/configuration effects, then ask only for the missing approval. Read [references/production.md](references/production.md) for the release sequence. Perform no production mutation before authorization.

## Finish with evidence

Review the final diff and observed result for introduced inconsistencies. Update `WORKLOG.md` for every task/milestone: required Markdown documents opened, checks/results, preview URL/process refresh, unavailable checks and whether production changed. Never record secrets or applicant data. Tick milestones only after explicit user confirmation.

Return the outcome, concise validation and the correct URL. Distinguish local work, deployed preview and public production.
