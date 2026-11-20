import type { InteractionLanguage } from '../channels/interaction-language.js';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { InputError, ServiceUnavailableError } from '../domain/errors.js';
import { structuredQuestionSchema, type QuestionInput } from './schema.js';

export const PRIVACY_POLICY_VERSION = 'consultation-1';
export const FREE_CONNECTION_POLICY_VERSION = 'free-connection-unreviewed-1';
const FREE_CONNECTION_WARNING = 'This free release forwards consultation content without contextual privacy review or automated answer validation. Do not include personal identifiers or credentials. Share only the context you choose to disclose; anonymity and factual correctness are not guaranteed.';
export const PRIVACY_WARNING =
  "Do not include information that could identify you or anyone else, including names, relatives' names, your employer or workplace, your school or university, addresses, contact details, or personal identifiers. Share only the minimum context needed for the analysis. Automatic checks cannot guarantee absolute anonymity.";
export const privacyVerdictSchema = z
  .object({
    status: z.enum(['approved', 'blocked', 'review_required']),
    reasons: z
      .array(
        z.enum([
          'personal_identifier',
          'credential',
          'indirect_identification',
          'insufficient_context',
          'uncertain',
        ]),
      )
      .max(10),
  })
  .strict()
  .refine(v => v.status === 'approved' ? v.reasons.length === 0 : v.reasons.length > 0,
    'A privacy decision must have consistent reasons');
export type PrivacyVerdict = z.infer<typeof privacyVerdictSchema>;
/** Runs inside a controlled boundary. Never use an external inference provider here. */
export interface ContextualInspector {
  inspect(text: string): Promise<PrivacyVerdict>;
}
export interface PrivacyApproval {
  // Historical receipt shape. The policy identifies whether review was required;
  // free-connection-unreviewed-1 is a content binding, never a reviewer verdict.
  id: string;
  policy: string;
  digest: string;
}
export function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function renderQuestion(input: QuestionInput, language: InteractionLanguage = 'en'): string {
  if (typeof input === 'string') {
    if (!input.trim())
      throw new InputError(
        'VALIDATION_ERROR',
        'Provide an objective and at least one question',
      );
    // Legacy text remains data and passes exactly the same privacy gate.
    return input.trim();
  }
  const parsed = structuredQuestionSchema.safeParse(input);
  if (!parsed.success)
    throw new InputError(
      'QUESTION_INVALID',
      'Provide a valid structured question',
    );
  const q = parsed.data;
  const labels = language === 'pt-BR' ? ['Objetivo','Contexto','Fatos conhecidos','Hipóteses','Perguntas','Restrições','Resposta esperada'] : ['Objective','Context','Known facts','Hypotheses','Questions','Constraints','Expected response'];
  return [
    `${labels[0]}\n${q.objective}`,
    q.context && `${labels[1]}\n${q.context}`,
    q.facts?.length &&
      `${labels[2]}\n${q.facts.map((v) => `- ${v}`).join('\n')}`,
    q.hypotheses?.length &&
      `${labels[3]}\n${q.hypotheses.map((v) => `- ${v}`).join('\n')}`,
    `${labels[4]}\n${q.questions.map((v, i) => `${i + 1}. ${v}`).join('\n')}`,
    q.constraints && `${labels[5]}\n${q.constraints}`,
    q.expectedResponse && `${labels[6]}\n${q.expectedResponse}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
export const QUESTION_TRANSPORT_SUFFIX =
  '\n\nSend your answer here. You will confirm it before sending. Send DECLINE if you cannot answer. Do not request information that could identify the user or anyone else.';
export function questionEnvelope(content: string, language: InteractionLanguage = 'en'): string {
  const suffix = language === 'pt-BR' ? '\n\nEnvie sua resposta aqui. Você deverá confirmá-la antes do envio. Envie DECLINE se não puder responder. Não solicite informações que possam identificar a pessoa usuária ou qualquer outra pessoa.' : QUESTION_TRANSPORT_SUFFIX;
  if (
    content.length > 4000 ||
    content.length + suffix.length > 4096
  )
    throw new InputError(
      'QUESTION_TOO_LONG',
      'The rendered question exceeds the transport limit; shorten it before requesting a quote',
    );
  return content + suffix;
}
function transportLimit(envelope: string): string {
  if (envelope.length > 4096)
    throw new InputError(
      'QUESTION_TOO_LONG',
      'The rendered question and transport instructions exceed 4,096 characters; shorten the question before quotation',
    );
  return envelope;
}
export function freeQuestionEnvelope(content: string, language: InteractionLanguage = 'en'): string {
  return transportLimit(
    `${questionEnvelope(content, language)}\n\n${language === 'pt-BR' ? 'Esta pergunta não é remunerada, conforme suas configurações.' : 'This question is unpaid, according to your settings.'}`,
  );
}
export function paidQuestionEnvelope(
  content: string,
  terms: {
    fundAmount: bigint;
    responseTimeoutMs: number;
    maxDispatchAttempts: number;
  },
  attempt: number,
  language: InteractionLanguage = 'en',
): string {
  if (!Number.isSafeInteger(attempt) || attempt<1 || attempt>terms.maxDispatchAttempts)
    throw new InputError('DISPATCH_ATTEMPT_INVALID','The dispatch attempt is outside the configured limit');
  const seconds=Math.ceil(terms.responseTimeoutMs/1000);
  const duration=seconds%60===0 ? `${seconds/60} ${seconds===60 ? 'minute':'minutes'}` : `${seconds} ${seconds===1 ? 'second':'seconds'}`;
  const reward = `${terms.fundAmount / 1_000_000n}.${(terms.fundAmount % 1_000_000n).toString().padStart(6, '0')}`;
  return transportLimit(
    language === 'pt-BR'
      ? `Recompensa: ${reward} tokens de teste\nTempo de resposta: ${seconds%60===0 ? `${seconds/60} ${seconds===60 ? 'minuto':'minutos'}` : `${seconds} ${seconds===1 ? 'segundo':'segundos'}`}\n\n${questionEnvelope(content, language)}`
      : `Reward: ${reward} test tokens\nResponse time: ${duration}\n\n${questionEnvelope(content, language)}`,
  );
}

export class PrivacyService {
  constructor(private readonly contextual?: ContextualInspector,
    private readonly policy: typeof PRIVACY_POLICY_VERSION | typeof FREE_CONNECTION_POLICY_VERSION = PRIVACY_POLICY_VERSION) {}
  static forFreeConnection(): PrivacyService {
    return new PrivacyService(undefined, FREE_CONNECTION_POLICY_VERSION);
  }
  get policyVersion() { return this.policy; }
  get warning() { return this.policy === FREE_CONNECTION_POLICY_VERSION ? FREE_CONNECTION_WARNING : PRIVACY_WARNING; }
  get configured() {
    return !!this.contextual;
  }
  async approve(text: string): Promise<PrivacyApproval> {
    return this.inspect(text, text);
  }
  /** Only server-generated transport metadata is excluded from identifier patterns.
   * Every free-text field must be in sharedText; contextual inspection still sees
   * the entire exact envelope and its approval digest covers that envelope.
   */
  async approveEnvelope(
    envelope: string,
    sharedText: string,
  ): Promise<PrivacyApproval> {
    return this.inspect(envelope, sharedText);
  }
  private async inspect(
    text: string,
    sharedText: string,
  ): Promise<PrivacyApproval> {
    // These checks never attempt to prove the absence of contextual identifiers.
    if (
      /[\p{Cf}]/u.test(text) ||
      [...text].some((c) => {
        const n = c.codePointAt(0)!;
        return (n < 32 && ![9, 10, 13].includes(n)) || n === 127;
      })
    )
      throw new InputError(
        this.policy === FREE_CONNECTION_POLICY_VERSION ? 'CONTENT_INVALID' : 'PRIVACY_REVIEW_REQUIRED',
        'Remove invisible or unsupported control characters and resubmit',
      );
    if (this.policy === FREE_CONNECTION_POLICY_VERSION)
      return { id: randomUUID(), policy: this.policy, digest: digest(text) };
    const identifiers =
      /[\w.+-]+@[\w.-]+\.[a-z]{2,}|https?:\/\/\S+|@[a-z0-9_]{3,}|\+?\d[\d ().-]{7,}\d|\b[1-9A-HJ-NP-Za-km-z]{32,88}\b/iu;
    const secrets =
      /\b(?:password|api[_ -]?key|secret|seed phrase|private key)\s*[:=]\s*\S+/iu;
    if (identifiers.test(sharedText) || secrets.test(sharedText))
      throw new InputError(
        'PRIVACY_BLOCKED',
        'Remove personal identifiers, links or credentials and resubmit',
      );
    if (!this.contextual)
      throw new ServiceUnavailableError(
        'PRIVACY_CHECK_UNAVAILABLE',
        'Contextual privacy inspection is unavailable; no content was shared or quoted',
      );
    let verdict: PrivacyVerdict;
    try {
      verdict = privacyVerdictSchema.parse(await this.contextual.inspect(text));
    } catch {
      throw new ServiceUnavailableError(
        'PRIVACY_CHECK_UNAVAILABLE',
        'Contextual privacy inspection could not complete',
      );
    }
    if (verdict.status !== 'approved')
      throw new InputError(
        verdict.status === 'blocked'
          ? 'PRIVACY_BLOCKED'
          : 'PRIVACY_REVIEW_REQUIRED',
        'Reformulate using less specific context and resubmit for a new inspection',
      );
    return {
      id: randomUUID(),
      policy: PRIVACY_POLICY_VERSION,
      digest: digest(text),
    };
  }
}

/** Loopback transport only. The authorized native harness performs model review;
 * this adapter never calls an inference API or promises offline processing. */
export class LoopbackContextualInspector implements ContextualInspector {
  private readonly url: URL;
  constructor(endpoint: string, private readonly timeoutMs = 120_000) {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 300_000)
      throw new Error('Privacy inspection timeout must be between 100 and 300,000 milliseconds');
    this.url = new URL(endpoint);
    if (
      this.url.protocol !== 'http:' ||
      !['127.0.0.1', '[::1]'].includes(this.url.hostname) ||
      this.url.username ||
      this.url.password
    )
      throw new Error(
        'Privacy inspector must use an explicit HTTP loopback address without credentials',
      );
  }
  async inspect(text: string): Promise<PrivacyVerdict> {
    const result = await fetch(this.url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ policy: PRIVACY_POLICY_VERSION, text }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!result.ok) throw new Error('Contextual inspection unavailable');
    return privacyVerdictSchema.parse(await result.json());
  }
}

export function configuredPrivacyService(): PrivacyService {
  const endpoint = process.env.PRIVACY_INSPECTOR_URL;
  return new PrivacyService(endpoint ? new LoopbackContextualInspector(endpoint,
    Number(process.env.PRIVACY_INSPECTOR_TIMEOUT_MS ?? 120_000)) : undefined);
}
