import type { InteractionLanguage } from '../channels/interaction-language.js';
import { MAX_EXPERT_ANSWER_CHARACTERS, MAX_EXPERT_MESSAGE_CHARACTERS } from '../channels/expert-text-limits.js';

/** A count with the thousands separator of the language: 65,536 in English, 65.536 in Brazilian Portuguese. */
export const formatCount = (value: number, language: InteractionLanguage) =>
  String(value).replace(/\B(?=(\d{3})+(?!\d))/g, language === 'pt-BR' ? '.' : ',');

/** The text the draft adds between two messages. Both the notices and the draft query use it. */
export const ANSWER_SEPARATOR = '\n\n';

const messages = (n: number, language: InteractionLanguage) => language === 'pt-BR' ? `${formatCount(n, language)} ${n === 1 ? 'mensagem' : 'mensagens'}` : `${formatCount(n, language)} ${n === 1 ? 'message' : 'messages'}`;
const characters = (n: number, language: InteractionLanguage) => language === 'pt-BR' ? `${formatCount(n, language)} ${n === 1 ? 'caractere' : 'caracteres'}` : `${formatCount(n, language)} ${n === 1 ? 'character' : 'characters'}`;

/**
 * The review notice sent after every message the specialist adds to the answer. It states what was received and the three ways out; it
 * never promises that deleting or editing a message in WhatsApp changes the answer (the service does not see those events).
 */
export function answerReviewText(parts: number, length: number, language: InteractionLanguage): string {
  return language === 'pt-BR'
    ? `Recebi ${messages(parts, language)} (${characters(length, language)}). Sua resposta ainda não foi enviada. Envie ENVIAR para enviar, escreva mais para acrescentar ou EDITAR para descartar tudo e recomeçar. Apagar uma mensagem no WhatsApp não a remove da resposta. Envie RECUSAR se não puder responder.`
    : `I received ${messages(parts, language)} (${characters(length, language)}). Your answer has not been sent yet. Send YES to send it, write more to add to it, or NO to discard everything and start over. Deleting a message in WhatsApp does not remove it from your answer. Send DECLINE if you cannot answer.`;
}

/** Recognises the review notice in either language (the channel adapters give it its own idempotency-key family). */
export const isAnswerReviewText = (content: string) => /^(I received \d[\d,]* messages?\b|Recebi \d[\d.]* mensage(m|ns)\b)/.test(content);

/**
 * The message that would take the answer past the total limit is not added. With an answer already started it says how much fits and
 * that sending still sends what exists; without one, that the message was not saved.
 */
export function answerOverflowText(language: InteractionLanguage, draft: { parts: number; length: number } | undefined, incoming: number): string {
  const limit = MAX_EXPERT_ANSWER_CHARACTERS;
  if (!draft) return language === 'pt-BR'
    ? `Sua resposta tem ${characters(incoming, language)}, acima do limite de ${formatCount(limit, language)} caracteres. Ela não foi salva; envie uma resposta menor.`
    : `Your answer has ${characters(incoming, language)}, above the limit of ${formatCount(limit, language)} characters. It was not saved; please send a shorter answer.`;
  const fits = Math.max(0, limit - draft.length - ANSWER_SEPARATOR.length);
  return language === 'pt-BR'
    ? `Esta mensagem passaria o limite de ${formatCount(limit, language)} caracteres da resposta e não foi acrescentada. Cabem mais ${characters(fits, language)}. Sua resposta até aqui (${messages(draft.parts, language)}, ${characters(draft.length, language)}) foi mantida: envie ENVIAR para enviá-la como está ou EDITAR para descartar tudo e recomeçar.`
    : `This message would take your answer past the limit of ${formatCount(limit, language)} characters, so it was not added. Up to ${characters(fits, language)} more fit. Your answer so far (${messages(draft.parts, language)}, ${characters(draft.length, language)}) was kept: send YES to send it as it is, or NO to discard everything and start over.`;
}

/** The notice for a text message too long for the channel. It now says that parts are added together (M27.3). */
export function longMessageText(language: InteractionLanguage, length: number): string {
  const limit = MAX_EXPERT_MESSAGE_CHARACTERS, total = MAX_EXPERT_ANSWER_CHARACTERS;
  return language === 'pt-BR'
    ? `Sua mensagem tem ${formatCount(length, language)} caracteres, acima do limite de ${formatCount(limit, language)} por mensagem. Ela não foi recebida; envie em partes menores, que serão somadas na mesma resposta (até ${formatCount(total, language)} caracteres no total).`
    : `Your message has ${formatCount(length, language)} characters, above the limit of ${formatCount(limit, language)} per message. It was not received; please send it in smaller parts, which are added together into the same answer (up to ${formatCount(total, language)} characters in total).`;
}
