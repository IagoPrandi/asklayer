import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { bearer } from '../interactions/access.js';
import { invitationInputSchema, type WhatsAppInvitationService } from './invitations.js';

/** Owner-scoped preparation only. There is deliberately no raw destination/send endpoint. */
export function registerInvitationRoutes(app: FastifyInstance, invitations: WhatsAppInvitationService) {
  const params = z.toJSONSchema(z.object({ id: z.string().uuid(), invitationId: z.string().uuid() }).strict(), { target: 'draft-7' });
  app.post<{ Params: { id: string } }>('/investigations/:id/invitations', { logLevel: 'silent', schema: {
    params: z.toJSONSchema(z.object({ id: z.string().uuid() }).strict(), { target: 'draft-7' }),
    body: z.toJSONSchema(invitationInputSchema, { target: 'draft-7' }),
  } }, request => invitations.create(request.params.id, request.body, bearer(request.headers.authorization)));
  app.get<{ Params: { id: string; invitationId: string } }>('/investigations/:id/invitations/:invitationId',
    { logLevel: 'silent', schema: { params } }, request => invitations.get(request.params.id, request.params.invitationId, bearer(request.headers.authorization)));
  app.delete<{ Params: { id: string; invitationId: string } }>('/investigations/:id/invitations/:invitationId',
    { logLevel: 'silent', schema: { params } }, request => invitations.cancel(request.params.id, request.params.invitationId, bearer(request.headers.authorization)));
}
