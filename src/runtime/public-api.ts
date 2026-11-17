import { AppError, InputError, NotFoundError, ServiceUnavailableError } from '../domain/errors.js';
import type { DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { authorizeInvestigation, ownerHash } from '../interactions/access.js';
import type { AskHumanApi } from '../mcp/api-client.js';
import { isOperatingHours } from './operating-hours.js';

/** Public-only boundary: legacy domain clients retain their historical contracts. */
export function createPublicOwnerApi(pool: DatabasePool, token: string, domain: () => Promise<AskHumanApi>,
  now: () => Date = () => new Date()): AskHumanApi {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try { return await operation(); }
    catch (error) {
      if (error instanceof AppError) throw error;
      throw new ServiceUnavailableError('PUBLIC_OPERATION_UNAVAILABLE', 'The operation is unavailable');
    }
  };
  const investigation = async (id: unknown) => {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw new NotFoundError('INVESTIGATION_NOT_FOUND', 'Investigation not found');
    await withTransaction(pool, client => authorizeInvestigation(client, id, token));
  };
  const call = async (id: string) => {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');
    const result = await pool.query(`SELECT 1 FROM calls c JOIN investigations i ON i.id=c.investigation_id
      WHERE c.id=$1 AND i.owner_hash=$2`, [id, ownerHash(token)]);
    // Missing, legacy and foreign-owner IDs have the same public response.
    if (result.rowCount !== 1) throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');
  };
  const financial = () => Promise.reject(new ServiceUnavailableError('PAYMENTS_DISABLED', 'Financial sessions are not available'));
  return {
    getServiceStatus: () => Promise.resolve({ access: 'individual', transport: 'streamable-http',
      operatingHours: '09:00-21:00 America/Sao_Paulo', withinOperatingHours: isOperatingHours(now()), launchPolicy: 'free-connection-unreviewed-1',
      contextualReview: 'not_in_first_launch', answerValidation: 'not_in_first_launch', payments: 'disabled', channelReadiness: 'not_checked' }),
    getConsultationContext: filters => run(async () => (await domain()).getConsultationContext(filters)),
    startSession: financial, getSession: financial, endSession: financial,
    askExpert: (question, topic, options) => run(async () => {
      if (!options?.investigationId) throw new InputError('INVESTIGATION_REQUIRED', 'A verified investigation is required');
      await investigation(options.investigationId);
      return (await domain()).askExpert(question, topic, options);
    }),
    sendFollowup: (id, message, options) => run(async () => {
      await call(id); return (await domain()).sendFollowup(id, message, options);
    }),
    getAnswer: id => run(async () => {
      await call(id); return (await domain()).getAnswer(id);
    }),
    stopResponses: id => run(async () => { await call(id); return (await domain()).stopResponses(id); }),
    interaction: (operation, input) => run(async () => {
      if (operation !== 'create_investigation') await investigation(input.investigationId);
      switch (operation) {
        case 'create_investigation': case 'invite_expert':
        case 'get_investigation': case 'update_investigation': case 'get_investigation_history':
        case 'get_answer_feedback': case 'record_answer_feedback': case 'share_answer_feedback':
          break;
        case 'get_expert_invitation': case 'cancel_expert_invitation': break;
        default: throw new InputError('INTERACTION_UNSUPPORTED', 'Unsupported interaction operation');
      }
      return (await domain()).interaction!(operation, input);
    }),
  };
}
