import type { DatabaseClient } from '../db/pool.js';
import { InputError } from '../domain/errors.js';
import { readPublicExpert } from '../preferences/public-expert.js';
import { investigationReportSchema, type InvestigationReport } from './schema.js';

export function reportSourceIds(report: InvestigationReport): string[] {
  const claims = [...report.findings, ...report.recommendations];
  if (claims.some(c => c.kind === 'expert_finding' && !c.sourceAnswerIds.length))
    throw new InputError('REPORT_SOURCES_REQUIRED', 'Expert findings require released answer references');
  if (report.disagreements.some(d => new Set(d.sourceAnswerIds).size < 2))
    throw new InputError('REPORT_SOURCE_INVALID', 'A disagreement requires two distinct answers');
  return [...new Set([...claims, ...report.disagreements].flatMap(c => c.sourceAnswerIds))];
}

export async function releasedReportSources(client: DatabaseClient, id: string, ids: string[]) {
  const sources = (await client.query<{
    answerId: string; answerVersion: number; questionId: string;
    callId: string; expertId: string; content: string;
  }>(`SELECT m.id "answerId",m.version "answerVersion",m.reply_to_message_id "questionId",
      m.call_id "callId",c.expert_id "expertId",m.content
      FROM messages m JOIN calls c ON c.id=m.call_id
      WHERE c.investigation_id=$1 AND m.id=ANY($2::uuid[]) AND m.author='expert'
      AND m.release_status IN ('not_required','released') ORDER BY m.created_at,m.id`, [id, ids])).rows;
  if (sources.length !== new Set(ids).size || sources.some(s => !s.questionId))
    throw new InputError('REPORT_SOURCE_INVALID', 'Sources must be attributed, released answers from this investigation');
  return sources;
}

/** Resolve permissions and finance again on every read, never from agent prose. */
export async function presentReport(client: DatabaseClient, id: string, objective: string,
  raw: unknown, costs: { spent: string; committed: string },
  calls: { id: string; status: string; pending_message_id: string | null }[], freePrivacy = false) {
  if (raw === undefined || typeof raw === 'string') return null;
  const report = investigationReportSchema.parse(raw);
  const sources = await releasedReportSources(client, id, reportSourceIds(report));
  const evidence: (typeof sources[number] & { expert: Awaited<ReturnType<typeof readPublicExpert>> })[] = [];
  // A transaction owns one PostgreSQL connection; queries must be sequential.
  for (const source of sources)
    evidence.push({ ...source, expert: await readPublicExpert(client, source.expertId, source.callId, undefined, freePrivacy) });
  const safe = (value: string) => value.replace(/[\\`*_[\]<>#|!]/g, '\\$&');
  const refs = (ids: string[]) => ids.length ? ` [answers: ${ids.join(', ')}]` : ' [No answer evidence]';
  const claim = (c: InvestigationReport['findings'][number]) =>
    `- ${c.kind === 'expert_finding' ? 'Expert finding' : c.kind === 'inference' ? 'AI inference' : 'Hypothesis'}: ${safe(c.text)}${refs(c.sourceAnswerIds)}`;
  const section = (title: string, lines: string[]) => `## ${title}\n${lines.length ? lines.join('\n') : 'None recorded.'}`;
  const pendingCollection = calls.filter(c => c.pending_message_id !== null);
  const markdown = [
    '# Investigation report', `Objective: ${safe(objective)}`,
    `Status: ${report.partial ? 'Partial' : 'Complete'}`,
    section('Scope', [safe(report.scope)]), section('Method', [safe(report.method)]),
    section('Findings', report.findings.map(claim)),
    section('Disagreements', report.disagreements.map(d => `- ${safe(d.text)}${refs(d.sourceAnswerIds)}`)),
    section('Recommendations', report.recommendations.map(claim)),
    section('Gaps and unperformed work', report.gaps.map(g => `- ${safe(g)}`)),
    section('Limitations', report.limitations.map(l => `- ${safe(l)}`)),
    section('Next steps', report.nextSteps.map(s => `- ${safe(s)}`)),
    section('Evidence', evidence.map(e => `- Answer ${e.answerId} v${e.answerVersion}; question ${e.questionId}; call ${e.callId}; expert ${safe(e.expert.alias)}${e.expert.name ? ` (${safe(e.expert.name)})` : ''}\n  Expert statement: ${safe(e.content)}`)),
    section('Costs and pending commitments', [
      `Spent: ${costs.spent} token base units. Committed: ${costs.committed} token base units.`,
      `Pending collection: ${pendingCollection.length} call(s). Completion does not stop collection or settle commitments.`,
    ]),
  ].join('\n\n');
  return { version: 1, markdown, evidence, costs: { unit: 'token_base_units', ...costs },
    pendingCollection: pendingCollection.map(c => ({ callId: c.id, status: c.status, questionId: c.pending_message_id })) };
}
