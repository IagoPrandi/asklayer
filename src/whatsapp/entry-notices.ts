import type { InteractionLanguage } from '../channels/interaction-language.js';
import { MAX_EXPERT_MESSAGE_CHARACTERS } from '../channels/expert-text-limits.js';
import { longMessageText } from '../consultations/answer-notices.js';

/** Reasons of an inbound specialist message that is refused but still answered; the event carries the sender, never the content. */
export const ANSWERED_REFUSALS = ['text_too_long', 'unsupported_message'] as const;
export type AnsweredRefusal = typeof ANSWERED_REFUSALS[number];
export const isAnsweredRefusal = (reason: string | undefined): reason is AnsweredRefusal => ANSWERED_REFUSALS.includes(reason as AnsweredRefusal);

/** Short private reply to a refused message. It names the reason and what to do; it never changes the answer draft. */
export function refusalNotice(reason: AnsweredRefusal, language: InteractionLanguage, length?: number): string {
  if (reason === 'unsupported_message') {
    return language === 'pt-BR'
      ? 'Só aceito mensagens de texto. Sua mensagem não foi recebida; envie sua resposta como texto.'
      : 'I only accept text messages. Your message was not received; please send your answer as text.';
  }
  return longMessageText(language, length ?? MAX_EXPERT_MESSAGE_CHARACTERS + 1);
}
