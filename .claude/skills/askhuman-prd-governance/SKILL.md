---
name: askhuman-prd-governance
description: Maintain AskHuman PRD governance, implementation status, evidence and user acceptance. Use when creating, adding, revising, moving or archiving a PRD; implementing its requirements; recording verification, acceptance or publication; or auditing consistency with the general implementation register. Does not authorize implementation, publication or transactions beyond the user's request.
---

# AskHuman PRD governance

Keep each specific PRD, `docs/PRDs/PRD-Geral-Implementacao.md` and `WORKLOG.md` consistent in the same task. Use the active checkout as the project root; never resolve project files relative to the installed skill or assume a fixed machine path.

## Read the current contract

- Read `AGENTS.md`, `.claude/CLAUDE.md` and relevant worklog entries. Attempt root `PRD.md`; if absent, record that fact and continue with the general register and affected specific PRDs without recreating it.
- Open the general register, then the affected PRD, its dependencies/precedence rules and relevant implementation/operations guides. Inspect `.claude/skills` for domain guidance and use `askhuman-post-change` when finishing project edits.
- Inspect Git status/diffs before editing. Include ignored PRDs in discovery: use `rg --files --hidden --no-ignore` with appropriate exclusions for dependencies, output, build and Git internals. Do not read credentials or private session artifacts to inventory documents. Git tracking is not evidence that a PRD does or does not exist.
- Preserve existing edits, renamed files, historical evidence and local ignore choices. Do not restore deleted root copies, force-stage ignored files or publish merely to synchronize documents.

## Update the governed records

| Trigger | Required action in the same task |
| --- | --- |
| Create/add a PRD | Use the next unused stable `PRD-NN` ID; add one overview row and one detailed section to the general register. Record objective, delivered scope, technical status, pending work, evidence and user acceptance. Do not reuse retired IDs. A PRD documenting existing work need not start as unimplemented. |
| Change requirements | Update the specific PRD and corresponding register entry, including dependencies, acceptance criteria and superseded decisions. Record the scope change in the worklog. Preserve accepted historical scope; new requirements need their own status. |
| Implement or verify | Compare requirements with source, tests, operational evidence and known gaps. Update delivered scope and remaining work in both documents. Record what ran, when, on which source/environment and with what limitations; cite preserved results as historical. |
| User accepts delivery | Identify the exact confirmed items and date from the conversation or a specific prior acceptance record. Tick only implemented, verified and explicitly accepted items, or items of an intermediate milestone approved by criteria under `.claude/CLAUDE.md` and `prd-etapas` §3 (record it as "por critérios", never as user acceptance). Reflect partial acceptance as partial; acceptance of code is not acceptance of a live pilot. |
| Move/rename | Preserve the ID; update the table, detailed section and incoming/outgoing local links. Check the inventory for both the old and new paths. |
| Archive/replace | Keep the specification/history accessible, mark it archived, record reason/date/successor and reconcile dependents. Archiving is not completion; do not delete evidence or silently retire requirements. |
| Publish | Record the source revision, destination and observed outcome only when publication was separately authorized and verified. Keep branch publication, preview and production distinct. |

Use the register's existing schema and status vocabulary rather than inventing parallel trackers. If a PRD has no milestone structure, describe its deliverables and acceptance without manufacturing checked tasks. Update its current summary when implementation evidence supersedes it, preserving dated historical records. If evidence conflicts, report the discrepancy and the source/date supporting each claim; do not silently choose the more optimistic claim.

## Decide status from evidence

Separate four dimensions: **implementation**, **verification**, **user acceptance** and **publication**. Record a blocking dependency alongside progress rather than erasing delivered work. Unknown or unavailable evidence stays explicitly unverified.

- Match status to the exact scope: implemented base milestones can coexist with unimplemented optional extensions. Do not label an entire PRD complete while required work is missing.
- Distinguish design/prototype from product runtime, synthetic tests from real transport/financial validation, and manual procedure from an exercised operating capability.
- An unchecked item can have code awaiting verification or acceptance. A checked item is historical acceptance of its documented scope, not permission to assert that later requirements passed.
- Do not infer completion from checkbox counts, a successful build, HTTP 200, related functionality or the absence of failures. Trace requirements to evidence and remaining obligations.
- Preserve AskHuman boundaries: feedback is not the answer-evaluation pipeline; on-chain beneficiary support is not a multi-expert product journey; free registration is not consent to invitations; delivery/read is not acceptance. A privacy gate implemented in code is not proof that a native reviewer is operational.
- Do not invoke models/subagents, contact specialists, send messages, start pilots, migrate databases or move funds just to substantiate a documentation audit. Report missing evidence and the next required validation. Execute additional work only within the user's authorized scope.

## Validate and finish

Run the bundled read-only checker from the checkout, using the actual installed or project skill path:

```powershell
python <skill-directory>/scripts/check_prds.py --root .
git diff --check
```

`check_prds.py` checks strict UTF-8, the current five-column overview, unique IDs/paths, one detailed section per entry, PRD file coverage and inline local link destinations in the general register. It discovers `PRD*.md` at the checkout root and recursively under `docs`, plus numbered `NN-PRD*.md` files under `docs`, excluding the general register itself. It includes archived PRDs retained in those locations; it does not assume a fixed inventory count. Review any PRDs discovered elsewhere manually. A failed check exits nonzero without edits or guessed repairs.

The checker does not assess whether prose is truthful, validate anchors/remote URLs, inspect private execution artifacts, or prove acceptance. Manually review these and affected specific-PRD links, dependency precedence, current versus historical claims, source/verification scope and checkbox transitions. Do not rewrite historical milestones just to make summaries agree.

Update the register's review date/history when governance information changes. Append a worklog entry for every task: Markdown documents opened, changed records, evidence, check outcomes, unresolved gaps and any actual preview/publication effects. Apply the project's post-change workflow; skill/documentation-only work needs no application build or preview restart unless runtime also changed.

Finish with the affected PRDs, updated status/remaining gaps and validation results. Link the general register or specific changed artifact. Never mark milestones simply because the documentation task is finished.
