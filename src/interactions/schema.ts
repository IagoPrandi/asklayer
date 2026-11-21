import { z } from 'zod';

const text = (max: number) => z.string().trim().min(1).max(max);
export const structuredQuestionSchema = z
  .object({
    version: z.literal(1),
    objective: text(600).optional(),
    context: text(1600).optional(),
    facts: z.array(text(300)).max(10).optional(),
    hypotheses: z.array(text(300)).max(10).optional(),
    questions: z.array(text(1000)).min(1).max(10),
    constraints: text(600).optional(),
    expectedResponse: text(600).optional(),
  })
  .strict();
export type StructuredQuestion = z.infer<typeof structuredQuestionSchema>;
// Bounded ingress permits the service to return QUESTION_TOO_LONG consistently.
// The rendered transport still enforces the 4,000 / 4,096 character ceilings.
export const questionSchema = z.union([text(16000), structuredQuestionSchema]);
export type QuestionInput = z.infer<typeof questionSchema>;
const reportClaimSchema = z.object({
  text: text(1200),
  kind: z.enum(['expert_finding', 'inference', 'hypothesis']),
  sourceAnswerIds: z.array(z.string().uuid()).max(100),
}).strict();
export const investigationReportSchema = z.object({
  version: z.literal(1),
  scope: text(1200),
  method: text(1200),
  partial: z.boolean(),
  findings: z.array(reportClaimSchema).min(1).max(30),
  disagreements: z.array(z.object({
    text: text(1200),
    sourceAnswerIds: z.array(z.string().uuid()).min(2).max(100),
  }).strict()).max(20),
  recommendations: z.array(reportClaimSchema).max(20),
  gaps: z.array(text(600)).max(30),
  limitations: z.array(text(600)).min(1).max(20),
  nextSteps: z.array(text(600)).max(20),
}).strict();
export type InvestigationReport = z.infer<typeof investigationReportSchema>;
export const investigationInputSchema = z
  .object({
    requestId: z.string().uuid(),
    objective: text(1000),
    deliverable: text(600),
    plan: z.array(text(600)).min(1).max(20),
    completionCriteria: z.array(text(400)).min(1).max(20),
    maxWaitSeconds: z.number().int().min(1).max(604800).default(86400),
  })
  .strict();
export const investigationUpdateSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    state: z
      .enum(['draft', 'active', 'paused', 'completed', 'cancelled'])
      .optional(),
    facts: z.array(text(600)).max(30).optional(),
    hypotheses: z.array(text(600)).max(30).optional(),
    gaps: z.array(text(600)).max(30).optional(),
    decisions: z.array(text(600)).max(30).optional(),
    summary: text(6000).optional(),
    sourceAnswerIds: z.array(z.string().uuid()).max(100).optional(),
    // Legacy Markdown remains a draft; completed reports use attributable claims.
    report: z.union([text(16000), investigationReportSchema]).optional(),
  })
  .strict();
const assessment = z.enum(['met', 'partially_met', 'not_met', 'not_assessed']);
export const feedbackInputSchema = z
  .object({
    requestId: z.string().uuid(),
    answerId: z.string().uuid(),
    answerVersion: z.number().int().positive(),
    origin: z.enum(['agent', 'user']),
    criteria: z
      .object({
        relevance: assessment,
        completeness: assessment,
        clarity: assessment,
        usefulness: assessment,
      })
      .strict(),
    comment: text(1200).describe('Private assessment or justification for the investigation.'),
    specialistComment: text(1200).describe('Separate non-identifying comment prepared for the specialist. Stored privately when recorded.').optional(),
    safetySignals: z
      .array(
        z.enum(['low_value', 'personal_data_requested', 'instruction_attempt']),
      )
      .max(3)
      .default([]),
  })
  .strict();
export const shareFeedbackSchema = z
  .object({
    requestId: z.string().uuid(),
    consent: z.literal(true),
    comment: text(1200),
    dimensions: z
      .array(z.enum(['relevance', 'completeness', 'clarity', 'usefulness']))
      .max(4)
      .default([]),
  })
  .strict();
export const professionalFields = [
  'specializations',
  'country',
  'region',
  'practiceContexts',
  'publicEducation',
  'languages',
] as const;
export const PROFESSIONAL_COUNTRY_MAX = 80;
export const ADDITIONAL_INFORMATION_MAX = 1000;
export const additionalInformationSchema = text(ADDITIONAL_INFORMATION_MAX)
  .refine(value => !/[\p{Cc}\p{Cf}]/u.test(value.replace(/\n/g, '')));
export const specializationTags = [
  'Customer onboarding',
  'Operations',
  'Logistics',
  'Implementation',
  'Customer success',
  'Process design',
  'Product strategy',
  'Market research',
  'Software engineering',
  'Security',
  'Finance',
  'Education',
  'Healthcare',
  'Law',
] as const;
export const professionalProfileSchema = z
  .object({
    specializations: z.array(z.enum(specializationTags)).max(10).optional(),
    country: text(PROFESSIONAL_COUNTRY_MAX).optional(),
    region: text(80).optional(),
    practiceContexts: z.array(text(100)).max(10).optional(),
    publicEducation: text(600).optional(),
    languages: z.array(text(60)).max(10).optional(),
  })
  .strict();
export const publicProfessionalSchema = professionalProfileSchema
  .extend({
    additionalInformation: additionalInformationSchema.optional(),
    source: z.literal('Self-declared'),
    version: z.number().int().positive(),
    updatedAt: z.string().datetime(),
  })
  .strict();
export type ProfessionalProfile = z.infer<typeof professionalProfileSchema>;
export const expertFilterSchema = z
  .object({
    subject: text(200).optional(),
    specialization: text(80).optional(),
    practiceContext: text(100).optional(),
    language: text(60).optional(),
    limit: z.number().int().min(1).max(25).optional(),
    cursor: z.string().min(1).max(512).optional(),
  })
  .strict();
export type ExpertFilters = z.infer<typeof expertFilterSchema>;
/** Missing published fields never count as a match. */
export function matchesProfessionalFilters(
  profile: ProfessionalProfile | undefined,
  filters: ExpertFilters,
): boolean {
  const same = (values: string[] | undefined, wanted: string | undefined) =>
    !wanted ||
    !!values?.some(
      (value) =>
        value.toLocaleLowerCase('en-US') === wanted.toLocaleLowerCase('en-US'),
    );
  return (
    same(profile?.specializations, filters.specialization) &&
    same(profile?.practiceContexts, filters.practiceContext) &&
    same(profile?.languages, filters.language)
  );
}
