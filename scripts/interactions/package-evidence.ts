import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const directory = path.resolve(process.argv[2] ?? '');
const root = path.resolve('output', 'interaction-tests');
if (!directory.startsWith(root + path.sep)) throw new Error('Choose one run under output/interaction-tests');
const eventSchema = z.object({ sequence: z.number().int(), at: z.string(), kind: z.string(), data: z.record(z.string(), z.unknown()) });
const chunkSchema = z.object({ id: z.string().uuid(), index: z.number().int().nonnegative(), total: z.number().int().min(1).max(2000), data: z.string().max(2000) });
const rows = (await readFile(path.join(directory, 'events.jsonl'), 'utf8')).trim().split('\n').map(line => eventSchema.parse(JSON.parse(line)));
const tools: { sequence: number; at: string; frames: number[]; name: string; arguments: unknown; result: Record<string, unknown> }[] = [];
const chunks = new Map<string, { parts: Map<number, string>; total: number; frames: number[]; at: string }>();
for (const row of rows) {
  if (row.kind !== 'mcp_tool') continue;
  const result = z.record(z.string(), z.unknown()).parse(row.data.result);
  if (!result.evidenceChunk) {
    tools.push({ sequence: row.sequence, at: row.at, frames: [row.sequence], name: String(row.data.tool), arguments: row.data.arguments, result });
    continue;
  }
  const chunk = chunkSchema.parse(result.evidenceChunk);
  const group = chunks.get(chunk.id) ?? { parts: new Map<number, string>(), total: chunk.total, frames: [], at: row.at };
  if (group.total !== chunk.total || chunk.index >= chunk.total || group.parts.has(chunk.index))
    throw new Error('Conflicting or duplicate evidence frame');
  group.parts.set(chunk.index, chunk.data); group.frames.push(row.sequence); chunks.set(chunk.id, group);
}
for (const group of chunks.values()) {
  if (group.parts.size !== group.total) throw new Error('Incomplete MCP evidence frames; package cannot be declared complete');
  const tool = z.object({ name: z.string(), arguments: z.unknown(), result: z.record(z.string(), z.unknown()) }).parse(
    JSON.parse(Array.from({ length: group.total }, (_, i) => group.parts.get(i)!).join('')));
  tools.push({ sequence: group.frames[0]!, at: group.at, frames: group.frames, ...tool });
}
tools.sort((a, b) => a.sequence - b.sequence);
await writeFile(path.join(directory, 'mcp-trace.jsonl'), tools.map(t => JSON.stringify(t)).join('\n') + '\n', 'utf8');
const observable = rows.filter(r => ['participant_message','expert_inbox','expert_notice','expert_reply_submitted','scenario_started','checkpoint','checkpoint_expired','control','stopped','resources_closed'].includes(r.kind));
const transcript = [...observable.map(r => ({ sequence: r.sequence, text: `## ${r.at} · #${r.sequence} · ${r.kind}\n\n${JSON.stringify(r.data, null, 2)}\n` })),
  ...tools.map(t => ({ sequence: t.sequence, text: `## ${t.at} · #${t.sequence} · MCP ${t.name}\n\n${JSON.stringify({ arguments: t.arguments, result: t.result, frames: t.frames }, null, 2)}\n` }))]
  .sort((a, b) => a.sequence - b.sequence).map(r => r.text).join('\n');
await writeFile(path.join(directory, 'transcript.md'), '# Functional test — synthetic participants and data\n\nPrivate synthetic user messages are labelled separately from actual expert inbox deliveries. Tool errors redact rejected candidates. No private model reasoning is recorded.\n\n' + transcript, 'utf8');
const reports = tools.filter(t => t.name === 'get_investigation').map(t => t.result.structuredContent as Record<string, unknown> | undefined)
  .filter((t): t is Record<string, unknown> => !!t?.report && typeof t.report === 'object');
if (reports.length) {
  // Preserve each investigation when independent scenarios share one recorded run.
  for (const report of reports) {
    const id = z.string().uuid().parse(report.investigationId);
    await writeFile(path.join(directory, `agent-report-${id}.json`), JSON.stringify(report, null, 2), 'utf8');
    const markdown = (report.report as Record<string, unknown>).markdown;
    if (typeof markdown === 'string') await writeFile(path.join(directory, `agent-report-${id}.md`), markdown, 'utf8');
  }
  const report = reports.at(-1)!;
  await writeFile(path.join(directory, 'agent-report.json'), JSON.stringify(report, null, 2), 'utf8');
  const markdown = (report.report as Record<string, unknown>).markdown;
  if (typeof markdown === 'string') await writeFile(path.join(directory, 'agent-report.md'), markdown, 'utf8');
}
const old = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8')) as Record<string, unknown>;
let recording: Record<string, unknown>;
try {
  recording = JSON.parse(await readFile(path.join(directory, 'video', 'recording-final.json'), 'utf8')) as Record<string, unknown>;
} catch (error) {
  if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  recording = { complete: false, stopReason: 'missing_finalization_metadata', video: null };
}
const manifest = { ...Object.fromEntries(Object.entries(old).filter(([key]) => !['nativeSessionIds','models'].includes(key))),
  schemaVersion: 2, status: recording.complete === false ? 'evidence_incomplete'
    : rows.some(r => r.kind === 'resources_closed') ? 'closed_pending_human_review' : 'in_progress',
  requestedModels: old.requestedModels ?? old.models ?? { user: 'gpt-luna', experts: 'gpt-luna', agent: 'gpt-6.1', agentEffort: 'low' },
  scenarios: [...new Set(rows.map(r => r.data.scenario).filter(s => typeof s === 'string'))],
  nativeSessions: rows.filter(r => r.kind === 'native_session').map(r => r.data),
  modelSelection: 'executor-observed native spawn; see role prompts and chat tool evidence',
  reasoningEffort: 'low for all tested agent sessions', video: { ...recording,
    path: typeof recording.video === 'string' ? `video/${recording.video}` : null },
  observableEvidence: { eventCount: rows.length, toolCalls: tools.length, completeFramedCalls: chunks.size,
    firstEvent: rows[0]?.at, lastEvent: rows.at(-1)?.at },
  excludedSecrets: ['control-session.json', 'agent-session.json'], tokenUsage: 'not_reported_by_environment',
  evaluation: 'See evaluation.json; package creation does not approve scenarios or human review',
};
await writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log(JSON.stringify({ directory, eventCount: rows.length, toolCalls: tools.length, framedCalls: chunks.size,
  videoComplete: recording.complete ?? 'not_recorded_by_older_recorder', reports: reports.length }));
