import { describe, expect, it } from 'vitest';
import { answerExcerpt, feedbackText, type AnswerIdentity } from '../src/interactions/feedback-text.js';
import { assertNoContactDetails } from '../src/interactions/contact-guard.js';
import { PrivacyService } from '../src/interactions/privacy.js';

// PRD-27 §5.9 (D-E27-11): the feedback message names the answer it is about.
const criteria = { relevance: 'met', completeness: 'partially_met', clarity: 'met', usefulness: 'not_assessed' } as const;
const dimensions = ['relevance', 'completeness', 'clarity', 'usefulness'] as const;
const identity = (extra: Partial<AnswerIdentity> = {}): AnswerIdentity => ({ position: 1, total: 2, createdAt: new Date('2026-11-24T20:16:00Z'), content: 'Vale a pena utilizar um agente autônomo para isso.', ...extra });
const text = (language: 'pt-BR' | 'en', answer = identity()) => feedbackText(criteria, [...dimensions], 'Explique como escolheu os grupos.', language, answer);
const loneSurrogate = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

describe('M27.4.6 the feedback identifies the answer', () => {
  it('criterion 5: the Portuguese header has the number and the total, the date and time of São Paulo and the start of the answer', () => {
    const [header] = text('pt-BR').split('\n');
    expect(header).toBe('Feedback sobre sua resposta 1 de 2 (24/11 às 17:16): «Vale a pena utilizar um agente autônomo para isso.»');
  });

  it('criterion 5: the English header says the same, with an equivalent date', () => {
    const [header] = text('en').split('\n');
    expect(header).toBe('Feedback on your answer 1 of 2 (Nov 24 at 17:16, São Paulo time): «Vale a pena utilizar um agente autônomo para isso.»');
    expect(text('en', identity({ position: 2, total: 3 })).split('\n')[0]).toContain('answer 2 of 3');
  });

  it('criterion 5: the date and the hour are those of São Paulo, also when the day differs from UTC', () => {
    const lateNight = identity({ createdAt: new Date('2026-11-25T02:30:00Z') });
    expect(text('pt-BR', lateNight).split('\n')[0]).toContain('(24/11 às 23:30)');
    expect(text('en', lateNight).split('\n')[0]).toContain('(Nov 24 at 23:30,');
    const midnight = identity({ createdAt: new Date('2026-12-01T03:05:00Z') });
    expect(text('pt-BR', midnight).split('\n')[0]).toContain('(01/12 às 00:05)');
  });

  it('criterion 5: the rest of the message keeps the criteria, the comment and the closing, in both languages', () => {
    const pt = text('pt-BR').split('\n');
    expect(pt.slice(1)).toEqual(['Relevância: Atendido', 'Completude: Parcialmente atendido', 'Clareza: Atendido', 'Utilidade: Não avaliado',
      'Explique como escolheu os grupos.', '', 'Você não precisa responder nem fazer nenhum trabalho adicional.']);
    const en = text('en').split('\n');
    expect(en.slice(1)).toEqual(['relevance: met', 'completeness: partially_met', 'clarity: met', 'usefulness: not_assessed',
      'Explique como escolheu os grupos.', '', 'No response or additional work is requested.']);
  });

  it('criterion 5: an answer of 5,000 characters only shows its start, cut with an ellipsis', () => {
    const long = identity({ content: `${'abcdefghij'.repeat(500)}FINAL-MARKER` });
    const message = text('pt-BR', long);
    const [header] = message.split('\n');
    expect(header).toContain(`«${'abcdefghij'.repeat(8)}…»`);
    expect(message).not.toContain('FINAL-MARKER');
    expect(message.length).toBeLessThan(500);
  });

  it('criterion 5: line breaks and runs of spaces become one space', () => {
    expect(answerExcerpt('  First line\n\nsecond\tline   with   spaces\r\nlast  ')).toBe('First line second line with spaces last');
    const [header] = text('en', identity({ content: 'Line one\nLine two' })).split('\n');
    expect(header).toContain('«Line one Line two»');
    expect(text('en', identity({ content: 'Line one\nLine two' })).split('\n')).toHaveLength(8);
  });

  it('criterion 5: the cut never splits a surrogate pair, a combined mark or a flag', () => {
    const cases: [string, string][] = [
      [`${'a'.repeat(79)}😀😀`, `${'a'.repeat(79)}😀…`],
      [`${'a'.repeat(79)}🇧🇷zzz`, `${'a'.repeat(79)}🇧🇷…`],
      [`${'a'.repeat(79)}éxyz`, `${'a'.repeat(79)}é…`],
      [`${'a'.repeat(80)}😀`, `${'a'.repeat(80)}…`],
    ];
    for (const [content, expected] of cases) {
      const excerpt = answerExcerpt(content);
      expect(excerpt).toBe(expected);
      expect(loneSurrogate.test(excerpt)).toBe(false);
    }
    // Exactly the limit: nothing is cut, so there is no ellipsis.
    expect(answerExcerpt('a'.repeat(80))).toBe('a'.repeat(80));
    expect(answerExcerpt('a'.repeat(81))).toBe(`${'a'.repeat(80)}…`);
  });

  it('criterion 5: invisible and control characters of the answer are dropped, so the privacy gate accepts the message', async () => {
    const dirty = identity({ content: 'Texto​ com controle⁠ e‍ invisíveis' });
    const message = text('pt-BR', dirty);
    expect(message).toContain('«Texto com controle e invisíveis»');
    await expect(PrivacyService.forFreeConnection().approveEnvelope(message, message)).resolves.toBeDefined();
  });

  it('criterion 5: a start of the answer that trips the contact check is left out of the header, in both languages, and the rest stays', () => {
    for (const content of ['Veja em exemplo.com.br para detalhes', 'Ligue para 11 99999-9999 hoje', 'Escreva para alguem@exemplo.org']) {
      const pt = text('pt-BR', identity({ content }));
      expect(pt.split('\n')[0]).toBe('Feedback sobre sua resposta 1 de 2 (24/11 às 17:16)');
      expect(() => assertNoContactDetails(pt)).not.toThrow();
      expect(pt).toContain('Explique como escolheu os grupos.');
      expect(pt).toContain('Relevância: Atendido');
      expect(pt).toContain('Você não precisa responder');
      expect(text('en', identity({ content })).split('\n')[0]).toBe('Feedback on your answer 1 of 2 (Nov 24 at 17:16, São Paulo time)');
    }
    expect(() => assertNoContactDetails(text('pt-BR'))).not.toThrow();
  });

  it('criterion 5: a comment with a contact is not rescued by dropping the excerpt: the message still trips the check', () => {
    const message = feedbackText(criteria, [...dimensions], 'Me escreva em alguem@exemplo.org', 'pt-BR', identity());
    expect(message.split('\n')[0]).toContain('«Vale a pena');
    expect(() => assertNoContactDetails(message)).toThrowError(expect.objectContaining({ code: 'PERSONAL_CONTACT_NOT_ALLOWED' }));
  });
});
