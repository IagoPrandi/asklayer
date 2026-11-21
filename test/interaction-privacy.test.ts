import { invitationCommand } from '../src/channels/interaction-command.js';
import { participationCommand } from '../src/whatsapp/participation.js';
import { describe, it, expect, vi } from 'vitest';
import {
  LoopbackContextualInspector,
  PrivacyService,
  questionEnvelope,
  freeQuestionEnvelope,
  renderQuestion,
} from '../src/interactions/privacy.js';

describe('interaction privacy boundary (contract tests, not contextual detection evidence)', () => {
  it('normalizes localized invitation and participation commands', () => {
    for (const command of ['accept', 'ACEITAR', 'sIm', 'yes']) expect(invitationCommand(command)).toBe('ACCEPT');
    for (const command of ['DECLINE', 'recusar', 'n\u00e3O', 'no']) expect(invitationCommand(command)).toBe('DECLINE');
    expect(participationCommand('pArAr')).toBe('STOP');
    expect(participationCommand('iniciar')).toBe('START');
    expect(participationCommand('STOP')).toBe('STOP');
    expect(participationCommand('START')).toBe('START');
  });
  it('preserves question lists and separates hypotheses from facts', () => {
    const rendered = renderQuestion({
      version: 1,
      objective: 'Compare approaches',
      facts: ['The product is standard.'],
      hypotheses: ['Assistance may improve activation.'],
      questions: [
        'Which operational trade-offs matter?',
        'Which signals favor assistance?',
        'What would you validate?',
      ],
    });
    expect(rendered).toContain('Known facts\n- The product is standard.');
    expect(rendered).toContain(
      'Hypotheses\n- Assistance may improve activation.',
    );
    expect(rendered).toContain(
      'Questions\n1. Which operational trade-offs matter?\n2. Which signals favor assistance?\n3. What would you validate?',
    );
  });
  it.each(['en', 'pt-BR'] as const)('renders optional and legacy objectives without a label or obsolete notices in %s', language => {
    const question = {version: 1 as const, questions: ['How?']};
    const without = renderQuestion(question, language);
    const withObjective = renderQuestion({...question, objective: 'Legacy context'}, language);
    expect(withObjective).toContain('Legacy context');
    expect(withObjective).not.toMatch(/Objective|Objetivo/);
    expect(without).toContain('How?');
    const envelope = freeQuestionEnvelope(withObjective, language);
    expect(envelope).not.toMatch(/Do not request|N\u00e3o solicite|unpaid|n\u00e3o \u00e9 remunerada/i);
    expect(envelope).toContain(language === 'pt-BR' ? 'RECUSAR' : 'DECLINE');
  });
  it.each([
    'person@example.com',
    'https://example.com/private',
    '+55 11 99999-1234',
    'api_key=secret-value',
    '@personal_handle',
  ])(
    'blocks direct identifiers before contextual processing: %s',
    async (identifier) => {
      const inspect = vi.fn();
      await expect(
        new PrivacyService({ inspect }).approve(`Context: ${identifier}`),
      ).rejects.toMatchObject({ code: 'PRIVACY_BLOCKED' });
      expect(inspect).not.toHaveBeenCalled();
    },
  );
  it.each(['blocked', 'review_required'] as const)(
    'never overrides contextual %s',
    async (status) => {
      const privacy = new PrivacyService({
        inspect: () =>
          Promise.resolve({ status, reasons: ['indirect_identification'] }),
      });
      await expect(
        privacy.approve('A rare role and a very small locality.'),
      ).rejects.toMatchObject({
        code:
          status === 'blocked' ? 'PRIVACY_BLOCKED' : 'PRIVACY_REVIEW_REQUIRED',
      });
    },
  );
  it('fails closed when absent, failing or malformed, without leaking inspected content', async () => {
    const sentinel = 'SYNTHETIC_PRIVATE_SENTINEL';
    for (const privacy of [
      new PrivacyService(),
      new PrivacyService({
        inspect: () => Promise.reject(new Error(sentinel)),
      }),
      new PrivacyService({
        inspect: () =>
          Promise.resolve({
            status: 'approved',
            reasons: [],
            extra: sentinel,
          } as never),
      }),
    ]) {
      try {
        await privacy.approve(sentinel);
        expect.fail('Inspection should fail');
      } catch (error) {
        expect(error).toMatchObject({ code: 'PRIVACY_CHECK_UNAVAILABLE' });
        expect(String(error)).not.toContain(sentinel);
      }
    }
  });
  it('binds approved content to an immutable digest and fresh inspection ID', async () => {
    const privacy = new PrivacyService({
      inspect: () => Promise.resolve({ status: 'approved', reasons: [] }),
    });
    const [first, second, changed] = await Promise.all([
      privacy.approve('Generic question'),
      privacy.approve('Generic question'),
      privacy.approve('Changed question'),
    ]);
    expect(first.digest).toBe(second.digest);
    expect(first.id).not.toBe(second.id);
    expect(first.digest).not.toBe(changed.digest);
  });
  it.each([
    { status: 'approved', reasons: ['personal_identifier'] },
    { status: 'blocked', reasons: [] },
    { status: 'review_required', reasons: [] },
  ])('fails closed on an internally contradictory verdict: $status', async verdict => {
    const privacy = new PrivacyService({ inspect: () => Promise.resolve(verdict as never) });
    await expect(privacy.approve('Compare standard onboarding options.'))
      .rejects.toMatchObject({ code: 'PRIVACY_CHECK_UNAVAILABLE' });
  });
  it('rejects oversized rendered text instead of silently splitting or truncating', () => {
    expect(() => questionEnvelope('a'.repeat(4001))).toThrow(
      expect.objectContaining({ code: 'QUESTION_TOO_LONG' }),
    );
  });
  it.each([
    'https://example.com/inspect',
    'http://localhost:3000/inspect',
    'http://127.0.0.1.example.com/inspect',
    'http://user:password@127.0.0.1/inspect',
  ])('rejects an uncontrolled inspector boundary: %s', (url) => {
    expect(() => new LoopbackContextualInspector(url)).toThrow();
  });
});
