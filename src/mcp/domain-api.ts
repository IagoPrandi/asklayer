import { ServiceUnavailableError } from '../domain/errors.js';
import type { PaymentService } from '../payments/service.js';
import type { CallService } from '../services/call-service.js';
import type { InteractionService } from '../interactions/service.js';
import type { WhatsAppInvitationService } from '../whatsapp/invitations.js';
import type { AskHumanApi } from './api-client.js';

/** Shared domain adapter; neither HTTP transport nor channel lifecycle is constructed here. */
export function createDomainApi({ callService, interactions, invitations, payments }: {
  callService: CallService;
  interactions: InteractionService;
  invitations: WhatsAppInvitationService;
  payments?: PaymentService | undefined;
}, token?: string): AskHumanApi {
  return {
    getConsultationContext: filters => callService.getConsultationContext(undefined,filters),
    startSession: () => Promise.reject(new ServiceUnavailableError('PAYMENT_SIGNER_UNAVAILABLE', 'Paid sessions require the buyer signer through MCP stdio')),
    getSession: sessionId => {
      if (!payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Financial sessions require payments to be enabled');
      return payments.consultations.get(sessionId);
    },
    endSession: sessionId => {
      if (!payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Financial sessions require payments to be enabled');
      return payments.endSession(sessionId);
    },
    askExpert: (question, topic, options) => callService.createCall({ question, ...(topic !== undefined ? { topic } : {}), ...options, ...(token ? { accessToken: token } : {}) }, false),
    sendFollowup: (callId, message, options) => callService.addUserMessage(callId, message, undefined, {...options,...(token ? { accessToken: token } : {})}, false),
    getAnswer: (callId) => callService.getCall(callId,token),
    stopResponses: (callId) => callService.stopResponses(callId,token),
    interaction: (operation,input) => {
      const id = typeof input.investigationId === 'string' ? input.investigationId : '';
      const body = {...input}; delete body.investigationId;
      switch(operation) {
        case 'invite_expert': return invitations.create(id,body,token);
        case 'get_expert_invitation': return invitations.get(id,typeof input.invitationId === 'string' ? input.invitationId : '',token);
        case 'cancel_expert_invitation': return invitations.cancel(id,typeof input.invitationId === 'string' ? input.invitationId : '',token);
        case 'create_investigation': return interactions.create(input,token);
        case 'get_investigation': return interactions.get(id,token);
        case 'update_investigation': return interactions.update(id,body,token);
        case 'get_investigation_history': return interactions.history(id,token,input.cursor as string | undefined,input.limit as number | undefined);
        case 'get_answer_feedback': return interactions.listFeedback(id,token,input.cursor as string | undefined,input.limit as number | undefined);
        case 'record_answer_feedback': return interactions.feedback(id,body,token);
        case 'share_answer_feedback': { const feedbackId=body.feedbackId;delete body.feedbackId;return interactions.share(id,typeof feedbackId==='string' ? feedbackId : '',body,token); }
        default: throw new ServiceUnavailableError('INTERACTION_UNSUPPORTED','Unsupported interaction operation');
      }
    },
  };
}
