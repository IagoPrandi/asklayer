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
| Create/add a PRD | For an independent PRD or macro, use the next unused stable `PRD-NN` ID and add one overview row and detailed section to the general register. A stage derived from a macro belongs in that macro's stage table, without its own general-register entry. Update the parent's aggregate scope/status/pending work in the general register. Record objective, delivered scope, execution status, evidence and acceptance at the appropriate level. Consult WORKLOG.md for retired IDs; never reuse them. |
| Change requirements | Annotate the affected milestone in its owning stage PRD, even when closed; reconcile the specification, dependencies and criteria. Update the macro/general register only for aggregate scope/status changes. Record the event in WORKLOG. Preserve accepted historical scope; new requirements need their own status. |
| Implement or verify | Compare requirements with source, tests, operational evidence and known gaps. Update delivered scope and remaining work in both documents. Record what ran, when, on which source/environment and with what limitations; cite preserved results as historical. |
| User accepts delivery | Identify the exact confirmed items and date from the conversation or a specific prior acceptance record. Tick only implemented, verified and explicitly accepted items. Reflect partial acceptance as partial; acceptance of code is not acceptance of a live pilot. |
| Move/rename | Preserve the ID; update the table, detailed section and incoming/outgoing local links. Check the inventory for both the old and new paths. |
| Archive/replace | Keep the specification/history accessible, mark it archived, record reason/date/successor and reconcile dependents. Archiving is not completion; do not delete evidence or silently retire requirements. |
| Publish | Record the source revision, destination and observed outcome only when publication was separately authorized and verified. Keep branch publication, preview and production distinct. |

Use the register's existing schema and status vocabulary rather than inventing parallel trackers. If a PRD has no milestone structure, describe its deliverables and acceptance without manufacturing checked tasks. Update its current summary when implementation evidence supersedes it, preserving dated historical records. If evidence conflicts, report the discrepancy and the source/date supporting each claim; do not silently choose the more optimistic claim.

The general register contains only the current version and current aggregate state. Keep modification history, superseded snapshots and audit chronology in WORKLOG.md, without a History section or version-history line in the register. Preserve supporting evidence references needed to assess current status. Status describes execution of the specified scope; specification state, acceptance and publication remain separate.

## Record deviations in the owning milestone

When implementation differs from the plan, record the change inside the affected milestone of the PRD responsible for that stage. This applies during execution and after milestone closure; a WORKLOG entry, general-register summary or note elsewhere in the PRD does not replace the milestone annotation.

Record the date, originally planned behavior, actual behavior, reason, evidence/source revision, impact on acceptance criteria and remaining work, and a WORKLOG reference. Cite the decision or user instruction when applicable; missing evidence remains explicitly unverified. Reconcile the affected specification/criteria and cross-reference other milestones/stages if needed, preserving IDs and the original accepted scope.

For a closed milestone, add a dated correction or supplement in that milestone without erasing its original acceptance/date or presenting later work as originally accepted. A documentary clarification does not by itself reopen a milestone. Changed behavior, new criteria or a current regression must have their verification and acceptance status stated separately; old approval never approves the delta. Do not change checkboxes merely to make the records appear consistent. Reflect any resulting current execution gap in the stage, macro and aggregate register status, without copying the deviation chronology into the general register.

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

`check_prds.py` checks strict UTF-8, the current five-column overview, unique IDs/paths, one detailed section per top-level entry, hierarchical PRD coverage and inline local register links. It discovers `PRD*.md` and numbered names such as `00-PRD-MACRO-Topic.md` at the checkout root and recursively under `docs`, excluding the general register itself. A registered macro (title `# PRD MACRO ...`) covers its stages through table rows whose first cell is `E0`, `E1`, etc. and whose second cell links to a local PRD with matching title `# PRD E0 ...`, etc. The checker rejects missing/mismatched children, multiple ownership, stage duplication in the general register and register History sections/lines. Ordinary evidence links do not establish parenthood. It includes archived PRDs retained in those locations; it does not assume a fixed inventory count. Review any PRDs discovered elsewhere manually. A failed check exits nonzero without edits or guessed repairs.

The checker does not assess whether prose is truthful, validate anchors/remote URLs, inspect private execution artifacts, or prove acceptance. Manually review these and affected specific-PRD links, dependency precedence, current versus historical claims, source/verification scope and checkbox transitions. Confirm that each deviation is annotated in its owning milestone, including closed ones; preserve historical acceptance rather than rewriting it to make summaries agree.

Update only the register's current version/review date and current state when governance information changes. Append the modification history to a worklog entry for every task: Markdown documents opened, changed records, evidence, check outcomes, unresolved gaps and any actual preview/publication effects. Apply the project's post-change workflow; skill/documentation-only work needs no application build or preview restart unless runtime also changed.

Finish with the affected PRDs, updated status/remaining gaps and validation results. Link the general register or specific changed artifact. Never mark milestones simply because the documentation task is finished.
