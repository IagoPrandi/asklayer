const uuidSchema = { type: 'string', format: 'uuid' } as const;
export const paymentBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['signature'],
  properties: {
    signature: {
      type: 'string',
      minLength: 64,
      maxLength: 88,
      pattern: '^[1-9A-HJ-NP-Za-km-z]+$',
    },
  },
} as const;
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
    sessionId: uuidSchema,
    requestId: uuidSchema,
    investigationId: uuidSchema,
    buyerWallet: { type: 'string', minLength: 32, maxLength: 44 },
    question: z.toJSONSchema(questionSchema,{target:'draft-7'}),
    topic: nonBlankString(120),
  },
} as const;

export const addMessageBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['message'],
  properties: {
    message: z.toJSONSchema(questionSchema,{target:'draft-7'}),
    investigationId: uuidSchema,
    sessionId: uuidSchema,
    requestId: uuidSchema,
    buyerWallet: { type: 'string', minLength: 32, maxLength: 44 },
  },
} as const;

export const telegramUpdateBodySchema = {
  type: 'object',
  required: ['update_id'],
  properties: {
    update_id: { type: 'integer', minimum: 0 },
    message: {
      type: 'object',
      required: ['message_id'],
      properties: {
        message_id: { type: 'integer', minimum: 0 },
        from: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'integer', minimum: 1 } },
        },
        chat: {
          type: 'object',
          required: ['id', 'type'],
          properties: {
            id: { type: 'integer' },
            type: { type: 'string', enum: ['private', 'group', 'supergroup', 'channel'] },
          },
        },
        text: { type: 'string', maxLength: 4096 },
        reply_to_message: {
          type: 'object',
          required: ['message_id'],
          properties: { message_id: { type: 'integer', minimum: 0 } },
        },
      },
    },
  },
} as const;
import { z } from 'zod';
import { questionSchema } from '../interactions/schema.js';
