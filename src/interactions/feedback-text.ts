import type { z } from 'zod';
import type { InteractionLanguage } from '../channels/interaction-language.js';
import { InputError } from '../domain/errors.js';
import { assertNoContactDetails } from './contact-guard.js';
import type { feedbackInputSchema } from './schema.js';

type Criteria = z.infer<typeof feedbackInputSchema>['criteria'];
const labels: Record<keyof Criteria, string> = {
  relevance: 'Relevância', completeness: 'Completude', clarity: 'Clareza', usefulness: 'Utilidade',
};
const assessment: Record<Criteria[keyof Criteria], string> = {
  met: 'Atendido', partially_met: 'Parcialmente atendido', not_met: 'Não atendido', not_assessed: 'Não avaliado',
};

/** PRD-27 §5.9 (D-E27-11): which answer the feedback is about. */
export interface AnswerIdentity {
  /** Position of the answer among the released answers of the specialist in the consultation, by creation order (1-based). */
  position: number;
  total: number;
  createdAt: Date;
  /** Full text of the released answer; only the start of it reaches the message. */
  content: string;
}

/**
 * SQL columns `answer_position`, `answer_total`, `answer_created_at` and `answer_content` of the message aliased `m`:
 * the position counts the released answers of the same consultation up to this one, ordered by (created_at, id).
 */
export const ANSWER_IDENTITY_COLUMNS = `
  (SELECT count(*)::int FROM messages p WHERE p.call_id=m.call_id AND p.author='expert'
     AND p.release_status IN ('not_required','released') AND (p.created_at,p.id)<=(m.created_at,m.id)) answer_position,
  (SELECT count(*)::int FROM messages p WHERE p.call_id=m.call_id AND p.author='expert'
     AND p.release_status IN ('not_required','released')) answer_total,
  m.created_at answer_created_at, m.content answer_content`;

export interface AnswerIdentityRow {
  answer_position: number;
  answer_total: number;
  answer_created_at: Date;
  answer_content: string;
}
export const answerIdentityOf = (row: AnswerIdentityRow): AnswerIdentity =>
  ({ position: row.answer_position, total: row.answer_total, createdAt: row.answer_created_at, content: row.answer_content });

export const EXCERPT_GRAPHEMES = 80;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Start of the answer for the header: line breaks and runs of spaces become one space, invisible and control characters are
 * dropped (the privacy gate rejects them), and the cut is made between grapheme clusters, never inside a surrogate pair or an emoji.
 */
export function answerExcerpt(content: string): string {
  const text = content.replace(/[\p{Cc}\s]+/gu, ' ').replace(/\p{Cf}/gu, '').trim();
  const clusters: string[] = [];
  for (const { segment } of segmenter.segment(text)) {
    if (clusters.length === EXCERPT_GRAPHEMES) return `${clusters.join('').trimEnd()}…`;
    clusters.push(segment);
  }
  return text;
}

/** The contact check is the same one the message passes before leaving; a start of the answer that trips it is left out of the header. */
function sendable(excerpt: string): boolean {
  try { assertNoContactDetails(excerpt); return true; } catch (error) {
    if (error instanceof InputError) return false;
    throw error;
  }
}

/** `dd/mm às HH:mm` in America/Sao_Paulo (English: `Nov 24 at 17:16, São Paulo time`). */
function answerMoment(date: Date, pt: boolean): string {
  const part = (locale: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone: 'America/Sao_Paulo', ...options });
  const hours = part('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  if (pt) return `${part('pt-BR', { day: '2-digit', month: '2-digit' }).format(date)} às ${hours}`;
  return `${part('en-US', { month: 'short', day: 'numeric' }).format(date)} at ${hours}, São Paulo time`;
}

export function feedbackText(criteria: Criteria, dimensions: (keyof Criteria)[], comment: string, language: InteractionLanguage, answer: AnswerIdentity) {
  const pt = language === 'pt-BR';
  // The agent cannot fix the specialist's own text: when only the start of the answer trips the contact check, the header goes without it.
  const shown = answerExcerpt(answer.content);
  const excerpt = sendable(shown) ? shown : '';
  const moment = answerMoment(answer.createdAt, pt);
  const heading = pt
    ? `Feedback sobre sua resposta ${answer.position} de ${answer.total} (${moment})${excerpt ? `: «${excerpt}»` : ''}`
    : `Feedback on your answer ${answer.position} of ${answer.total} (${moment})${excerpt ? `: «${excerpt}»` : ''}`;
  const items = dimensions.map(dimension => pt
    ? `${labels[dimension]}: ${assessment[criteria[dimension]]}`
    : `${dimension}: ${criteria[dimension]}`);
  const closing = pt ? 'Você não precisa responder nem fazer nenhum trabalho adicional.' : 'No response or additional work is requested.';
  return `${heading}\n${items.join('\n')}\n${comment}\n\n${closing}`;
}
