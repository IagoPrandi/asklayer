# General (MUST FOLLOW)

- Always confirm (in the work log / PR description) that you opened the required markdown documents.
- Always update the **worklog** when you finish a milestone.
- Always update Worklog when you fihish any task
- Use [askhuman-prd-governance](.claude/skills/askhuman-prd-governance/SKILL.md) for PRD creation, revision, implementation tracking, acceptance, moves, archiving and consistency audits. Run its read-only inventory checker before finishing PRD governance changes.
- Read [the general implementation PRD](docs/PRDs/PRD-Geral-Implementacao.md) before creating or changing a PRD or implementing its requirements. In the same task, update its inventory, objective, implemented scope, technical status, pending work, evidence and explicit user acceptance whenever a PRD is created, added, revised, moved, archived or implemented. Preserve the distinction between implementation, verification, publication and user acceptance; never tick milestones without explicit user confirmation.
- Always mark (tick) the corresponding milestone ONLY after user confirmation.
- Never create useless files that do not improve functionality, security, or project understanding.
- Never use fallbacks that hide issues or errors.
- Always open folder .claude/skills to find relevant skill to do the task
- Always use UTF-8 english language in ui and ux
- Always respecting right spelling
- At the end of each task, always review the result for inconsistencies introduced by the changes.
- After modifying this project, follow `.claude/skills/askhuman-post-change/SKILL.md` to validate the result and refresh the actual running preview when needed. Deploy to production only when expressly requested and approved for the current release.
