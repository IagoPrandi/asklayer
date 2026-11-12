# General (MUST FOLLOW)

- Use [askhuman-prd-governance](skills/askhuman-prd-governance/SKILL.md) for PRD creation, revision, implementation tracking, acceptance, moves, archiving and consistency audits. Run its read-only inventory checker before finishing PRD governance changes.
- Read [the general implementation PRD](../docs/PRDs/PRD-Geral-Implementacao.md) before creating or changing a PRD or implementing its requirements, then read the affected specific PRD. Update the general inventory in the same task whenever a PRD is created, added, revised, moved, archived or implemented, including objective, delivered scope, technical status, pending work, evidence and explicit user acceptance. Keep implementation, verification, publication and acceptance distinct; tick milestones only after explicit user confirmation. If root PRD.md is absent, record that fact and use the general and specific PRDs without recreating it.
- Always confirm (in the work log / PR description) that you opened the required markdown documents.
- Always update the **Progress Tracker** when you finish a milestone.
- Always mark (tick) the corresponding milestone ONLY after user confirmation.
- Record changes from the planned scope inside the affected milestone of the PRD responsible for that stage, including already closed milestones. Note the date, planned versus actual behavior, reason, evidence and impact on criteria/pending work, with a WORKLOG reference. Preserve the original acceptance; any changed or added scope needs its own verification and explicit acceptance. Keep the general PRD current and aggregate, with document modification history only in WORKLOG.
- Never create useless files that do not improve functionality, security, or project understanding.
- Never use fallbacks that hide issues or errors.
- Always open folder .claude/skills to find relevant skill to do the task
- Always use UTF-8 language in ui and ux
- Always respecting right spelling
