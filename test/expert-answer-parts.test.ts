import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ANSWER_PART_CHARACTERS, splitAnswer } from '../src/consultations/answer-parts.js';
import { answerOverflowText, answerReviewText, formatCount, isAnswerReviewText, longMessageText } from '../src/consultations/answer-notices.js';
import { MAX_EXPERT_ANSWER_CHARACTERS } from '../src/channels/expert-text-limits.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const high = (code: number) => code >= 0xd800 && code <= 0xdbff;
const low = (code: number) => code >= 0xdc00 && code <= 0xdfff;
/** The parts must give back the text exactly, with no part longer than the limit and none that starts or ends inside a surrogate pair. */
function expectLossless(text: string, limit = ANSWER_PART_CHARACTERS) {
  const parts = splitAnswer(text, limit);
  expect(parts.join('')).toBe(text);
  expect(sha(parts.join(''))).toBe(sha(text));
  for (const part of parts) {
    expect(part.length).toBeLessThanOrEqual(limit);
    if (part.length) {
      expect(low(part.charCodeAt(0)), 'part starts inside a pair').toBe(false);
      expect(high(part.charCodeAt(part.length - 1)), 'part ends inside a pair').toBe(false);
    }
  }
  return parts;
}

describe('M27.3 splitting a long answer into parts', () => {
  it('keeps a text of exactly 20,000 characters, and the empty text, in one part', () => {
    expect(ANSWER_PART_CHARACTERS).toBe(20_000);
    const text = 'x'.repeat(20_000);
    expect(splitAnswer(text)).toEqual([text]);
    expect(splitAnswer('')).toEqual(['']);
    expect(splitAnswer('short')).toEqual(['short']);
  });

  it('splits 20,001 characters into two parts that give back the text', () => {
    const text = 'y'.repeat(20_001);
    const parts = expectLossless(text);
    expect(parts.map(part => part.length)).toEqual([20_000, 1]);
  });

  it('cuts a text without any space or line break at the limit', () => {
    const text = Array.from({ length: 55_555 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');
    const parts = expectLossless(text);
    expect(parts.map(part => part.length)).toEqual([20_000, 20_000, 15_555]);
  });

  it('prefers the end of a line, then a word break, near the limit', () => {
    const body = 'palavra '.repeat(4_000); // 32,000 characters, spaces only
    const lines = `${'a'.repeat(19_000)}\n${'b'.repeat(19_990)} ${'c'.repeat(30)}`;
    const byLine = expectLossless(lines);
    expect(byLine[0]!.endsWith('\n')).toBe(true);
    const byWord = expectLossless(body);
    expect(byWord[0]!.endsWith(' ')).toBe(true);
    expect(byWord[0]!.length).toBeGreaterThan(18_000);
    // A break found beyond the lookback window is not used: the cut stays at the limit.
    const far = `${'a'.repeat(5_000)} ${'b'.repeat(30_000)}`;
    expect(expectLossless(far)[0]!.length).toBe(20_000);
  });

  it('never splits a surrogate pair or an emoji sequence at the boundary', () => {
    const emoji = '😀'; // two UTF-16 units
    const family = '👨‍👩‍👧‍👦'; // seven code points joined, eleven units
    const accent = 'é'; // letter plus combining mark
    for (const unit of [emoji, family, accent]) {
      for (let pad = 0; pad < unit.length + 2; pad++) {
        const text = `${'z'.repeat(20_000 - unit.length + pad)}${unit}${'w'.repeat(30_000)}`;
        const parts = expectLossless(text);
        // The unit is whole inside exactly one part.
        expect(parts.filter(part => part.includes(unit))).toHaveLength(1);
        expect(parts.some(part => part.startsWith(unit.slice(1)) && !part.startsWith(unit))).toBe(false);
      }
    }
    // Nothing but pairs: every cut falls between two of them.
    const onlyEmoji = emoji.repeat(30_000);
    const parts = expectLossless(onlyEmoji);
    expect(parts.every(part => part.length % 2 === 0)).toBe(true);
  });

  it('splits 200,000 characters into at most 10 parts with nothing lost or repeated', () => {
    let seed = 12_345; // a deterministic text with no repeated stretch, so a repeated or missing part cannot hide
    const text = Array.from({ length: 200_000 }, () => String.fromCharCode(33 + (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % 90)).join('');
    const parts = expectLossless(text);
    expect(parts).toHaveLength(10);
    expect(new Set(parts).size).toBe(10);
    const mixed = `${'linha de texto\n'.repeat(13_333)}${'😀'.repeat(100)}`.slice(0, 199_999);
    expect(expectLossless(mixed).length).toBeLessThanOrEqual(11);
  });

  it('rejects an unusable limit instead of looping', () => {
    expect(() => splitAnswer('abc', 1)).toThrow('ANSWER_PART_LIMIT_INVALID');
  });
});

describe('M27.3 notices to the specialist', () => {
  it('states the count with the right singular and plural in English and Portuguese', () => {
    expect(answerReviewText(1, 1, 'en')).toBe('I received 1 message (1 character). Your answer has not been sent yet. Send YES to send it, write more to add to it, or NO to discard everything and start over. Deleting a message in WhatsApp does not remove it from your answer. Send DECLINE if you cannot answer.');
    expect(answerReviewText(3, 12_345, 'en')).toContain('I received 3 messages (12,345 characters).');
    expect(answerReviewText(1, 1, 'pt-BR')).toBe('Recebi 1 mensagem (1 caractere). Sua resposta ainda não foi enviada. Envie ENVIAR para enviar, escreva mais para acrescentar ou EDITAR para descartar tudo e recomeçar. Apagar uma mensagem no WhatsApp não a remove da resposta. Envie RECUSAR se não puder responder.');
    expect(answerReviewText(2, 200_000, 'pt-BR')).toContain('Recebi 2 mensagens (200.000 caracteres).');
    expect(answerReviewText(12, 1_234_567, 'pt-BR')).toContain('Recebi 12 mensagens (1.234.567 caracteres).');
  });

  it('says that EDITAR starts over and never promises that deleting a WhatsApp message removes it', () => {
    for (const language of ['en', 'pt-BR'] as const) {
      const text = answerReviewText(2, 50, language);
      expect(text).toMatch(language === 'en' ? /NO to discard everything and start over/ : /EDITAR para descartar tudo e recomeçar/);
      expect(text).toMatch(language === 'en' ? /does not remove it/ : /não a remove/);
    }
  });

  it('recognises the review notice in both languages and nothing else', () => {
    for (const language of ['en', 'pt-BR'] as const) {
      expect(isAnswerReviewText(answerReviewText(1, 5, language))).toBe(true);
      expect(isAnswerReviewText(answerReviewText(7, 70_000, language))).toBe(true);
    }
    expect(isAnswerReviewText('Your answer has been submitted.')).toBe(false);
    expect(isAnswerReviewText(answerOverflowText('en', { parts: 2, length: 10 }, 5))).toBe(false);
  });

  it('on overflow says how much fits and that sending sends what exists, in both languages', () => {
    const draft = { parts: 3, length: 195_004 };
    expect(answerOverflowText('en', draft, 5_000)).toBe('This message would take your answer past the limit of 200,000 characters, so it was not added. Up to 4,994 characters more fit. Your answer so far (3 messages, 195,004 characters) was kept: send YES to send it as it is, or NO to discard everything and start over.');
    expect(answerOverflowText('pt-BR', draft, 5_000)).toBe('Esta mensagem passaria o limite de 200.000 caracteres da resposta e não foi acrescentada. Cabem mais 4.994 caracteres. Sua resposta até aqui (3 mensagens, 195.004 caracteres) foi mantida: envie ENVIAR para enviá-la como está ou EDITAR para descartar tudo e recomeçar.');
    expect(answerOverflowText('en', { parts: 1, length: 199_998 }, 9)).toContain('Up to 0 characters more fit.');
    expect(answerOverflowText('pt-BR', { parts: 1, length: 199_997 }, 9)).toContain('Cabem mais 1 caractere.');
    expect(answerOverflowText('en', undefined, MAX_EXPERT_ANSWER_CHARACTERS + 1)).toBe('Your answer has 200,001 characters, above the limit of 200,000 characters. It was not saved; please send a shorter answer.');
    expect(answerOverflowText('pt-BR', undefined, 250_000)).toBe('Sua resposta tem 250.000 caracteres, acima do limite de 200.000 caracteres. Ela não foi salva; envie uma resposta menor.');
  });

  it('tells the specialist who sent a message that is too long to send it in parts that are added together', () => {
    expect(longMessageText('en', 70_000)).toBe('Your message has 70,000 characters, above the limit of 65,536 per message. It was not received; please send it in smaller parts, which are added together into the same answer (up to 200,000 characters in total).');
    expect(longMessageText('pt-BR', 70_000)).toBe('Sua mensagem tem 70.000 caracteres, acima do limite de 65.536 por mensagem. Ela não foi recebida; envie em partes menores, que serão somadas na mesma resposta (até 200.000 caracteres no total).');
    expect(formatCount(1_234_567, 'en')).toBe('1,234,567');
    expect(formatCount(999, 'pt-BR')).toBe('999');
  });
});
