const uuidSchema = { type: 'string', format: 'uuid' } as const;
const nonBlankString = (maxLength: number) =>
  ({ type: 'string', minLength: 1, maxLength, pattern: '\\S' }) as const;

export const callIdParamsSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id'],
  properties: { id: uuidSchema },
} as const;

export const createCallBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['question', 'topic'],
  properties: {
    expertId: uuidSchema,
    question: nonBlankString(4000),
    topic: nonBlankString(120),
  },
} as const;

export const addMessageBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['message'],
  properties: { message: nonBlankString(4000) },
} as const;
