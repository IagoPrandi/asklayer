import type { QueryResultRow } from 'pg';
import { ConflictError, InputError, NotFoundError } from '../domain/errors.js';
import type { CallAnswer, CallStatus, CallSummary, Expert } from '../domain/types.js';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import type { ExpertMessenger } from '../telegram/client.js';

interface ExpertRow extends QueryResultRow {
  id: string;
  name: string;
  specialty: string;
  telegram_user_id: string;
}

interface CallRow extends QueryResultRow {
  id: string;
  status: CallStatus;
  original_question: string;
  topic: string;
  created_at: Date;
  expert_id: string;
  expert_name: string;
  expert_specialty: string;
}

interface MessageRow extends QueryResultRow {
  id: string;
  author: 'expert';
  content: string;
  created_at: Date;
}

interface CreateCallInput {
  expertId?: string;
  question: string;
  topic: string;
}

interface TelegramReplyInput {
  updateId: number;
  telegramUserId: string;
  replyToMessageId: number;
  content: string;
}

export type TelegramReplyOutcome =
  | 'accepted'
  | 'ignored_duplicate'
  | 'ignored_unknown_reply'
  | 'ignored_closed_call'
  | 'ignored_unsupported_update';

export class CallService {
  constructor(
    private readonly pool: DatabasePool,
    private readonly messenger: ExpertMessenger,
  ) {}

  async createCall(input: CreateCallInput): Promise<CallSummary> {
    const question = requireText(input.question, 'question');
    const topic = requireText(input.topic, 'topic');

    return withTransaction(this.pool, async (client) => {
      const expert = input.expertId
        ? await this.lockExpertById(client, input.expertId)
        : await this.lockAvailableExpertByTopic(client, topic);

      let result;
      try {
        result = await client.query<{ id: string; status: CallStatus }>(
          `
            INSERT INTO calls (expert_id, original_question, topic)
            VALUES ($1, $2, $3)
            RETURNING id, status
          `,
          [expert.id, question, topic],
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictError(
            'EXPERT_HAS_OPEN_CALL',
            'The selected expert already has an open call',
          );
        }
        throw error;
      }

      const call = result.rows[0];
      if (!call) throw new Error('The database did not return the created call');

      const telegramMessageId = await this.messenger.sendMessage(
        expert.telegram_user_id,
        question,
      );
      await this.recordOutgoingTelegramMessage(client, telegramMessageId, call.id, expert.id);

      return { callId: call.id, status: call.status, expert: toExpert(expert) };
    });
  }

  async getCall(callId: string): Promise<CallAnswer> {
    return withTransaction(this.pool, async (client) => {
      const callResult = await client.query<CallRow>(
        `
          SELECT c.id, c.status, c.original_question, c.topic, c.created_at,
                 e.id AS expert_id, e.name AS expert_name, e.specialty AS expert_specialty
          FROM calls c
          JOIN experts e ON e.id = c.expert_id
          WHERE c.id = $1
        `,
        [callId],
      );
      const call = callResult.rows[0];
      if (!call) throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');

      const messagesResult = await client.query<MessageRow>(
        `
          SELECT id, author, content, created_at
          FROM messages
          WHERE call_id = $1
            AND author = 'expert'
            AND delivered_to_agent = false
          ORDER BY created_at, id
          FOR UPDATE
        `,
        [callId],
      );

      const messageIds = messagesResult.rows.map(({ id }) => id);
      if (messageIds.length > 0) {
        await client.query(
          'UPDATE messages SET delivered_to_agent = true WHERE id = ANY($1::uuid[])',
          [messageIds],
        );
      }

      return {
        callId: call.id,
        status: call.status,
        originalQuestion: call.original_question,
        topic: call.topic,
        createdAt: call.created_at.toISOString(),
        expert: {
          id: call.expert_id,
          name: call.expert_name,
          specialty: call.expert_specialty,
        },
        messages: messagesResult.rows.map((message) => ({
          id: message.id,
          author: message.author,
          content: message.content,
          createdAt: message.created_at.toISOString(),
        })),
      };
    });
  }

  async addUserMessage(
    callId: string,
    rawContent: string,
  ): Promise<{ messageId: string; status: CallStatus }> {
    const content = requireText(rawContent, 'message');

    return withTransaction(this.pool, async (client) => {
      const callResult = await client.query<{
        status: CallStatus;
        expert_id: string;
        telegram_user_id: string;
      }>(
        `
          SELECT c.status, c.expert_id, e.telegram_user_id
          FROM calls c
          JOIN experts e ON e.id = c.expert_id
          WHERE c.id = $1
          FOR UPDATE OF c
        `,
        [callId],
      );
      const call = callResult.rows[0];
      if (!call) throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');
      if (call.status === 'closed') {
        throw new ConflictError('CALL_CLOSED', 'Messages cannot be added to a closed call');
      }

      // Serialize follow-ups with call creation, which locks the same expert row.
      await client.query('SELECT id FROM experts WHERE id = $1 FOR UPDATE', [call.expert_id]);

      const competingCall = await client.query<{ id: string }>(
        `
          SELECT id
          FROM calls
          WHERE expert_id = $1 AND status = 'open' AND id <> $2
          LIMIT 1
        `,
        [call.expert_id, callId],
      );
      if (competingCall.rowCount !== 0) {
        throw new ConflictError(
          'EXPERT_HAS_OPEN_CALL',
          'The expert is currently handling another open call',
        );
      }

      const messageResult = await client.query<{ id: string }>(
        `
          INSERT INTO messages (call_id, author, content)
          VALUES ($1, 'user', $2)
          RETURNING id
        `,
        [callId, content],
      );
      const message = messageResult.rows[0];
      if (!message) throw new Error('The database did not return the created message');

      if (call.status === 'answered') {
        await client.query("UPDATE calls SET status = 'open' WHERE id = $1", [callId]);
      }

      const telegramMessageId = await this.messenger.sendMessage(
        call.telegram_user_id,
        content,
      );
      await this.recordOutgoingTelegramMessage(
        client,
        telegramMessageId,
        callId,
        call.expert_id,
      );

      return { messageId: message.id, status: 'open' };
    });
  }

  async recordTelegramReply(input: TelegramReplyInput): Promise<TelegramReplyOutcome> {
    return withTransaction(this.pool, async (client) => {
      const updateResult = await client.query(
        `
          INSERT INTO telegram_updates (telegram_update_id)
          VALUES ($1)
          ON CONFLICT DO NOTHING
          RETURNING telegram_update_id
        `,
        [input.updateId],
      );
      if (updateResult.rowCount === 0) return 'ignored_duplicate';

      const mappingResult = await client.query<{ call_id: string; status: CallStatus }>(
        `
          SELECT tm.call_id, c.status
          FROM telegram_messages tm
          JOIN experts e ON e.id = tm.expert_id
          JOIN calls c ON c.id = tm.call_id
          WHERE e.telegram_user_id = $1
            AND tm.telegram_message_id = $2
          FOR UPDATE OF c
        `,
        [input.telegramUserId, input.replyToMessageId],
      );
      const mapping = mappingResult.rows[0];
      if (!mapping) return 'ignored_unknown_reply';
      if (mapping.status === 'closed') return 'ignored_closed_call';

      await client.query(
        `
          INSERT INTO messages (call_id, author, content)
          VALUES ($1, 'expert', $2)
        `,
        [mapping.call_id, input.content],
      );
      await client.query("UPDATE calls SET status = 'answered' WHERE id = $1", [mapping.call_id]);
      return 'accepted';
    });
  }

  private async recordOutgoingTelegramMessage(
    client: DatabaseClient,
    telegramMessageId: number,
    callId: string,
    expertId: string,
  ): Promise<void> {
    await client.query(
      `
        INSERT INTO telegram_messages (telegram_message_id, call_id, expert_id)
        VALUES ($1, $2, $3)
      `,
      [telegramMessageId, callId, expertId],
    );
  }

  private async lockExpertById(client: DatabaseClient, expertId: string): Promise<ExpertRow> {
    const result = await client.query<ExpertRow>(
      'SELECT id, name, specialty, telegram_user_id FROM experts WHERE id = $1 FOR UPDATE',
      [expertId],
    );
    const expert = result.rows[0];
    if (!expert) throw new NotFoundError('EXPERT_NOT_FOUND', 'Expert not found');
    return expert;
  }

  private async lockAvailableExpertByTopic(
    client: DatabaseClient,
    topic: string,
  ): Promise<ExpertRow> {
    const result = await client.query<ExpertRow>(
      `
        SELECT e.id, e.name, e.specialty, e.telegram_user_id
        FROM experts e
        WHERE lower(e.specialty) = lower($1)
          AND NOT EXISTS (
            SELECT 1 FROM calls c WHERE c.expert_id = e.id AND c.status = 'open'
          )
        ORDER BY e.id
        FOR UPDATE OF e SKIP LOCKED
        LIMIT 1
      `,
      [topic],
    );
    const expert = result.rows[0];
    if (expert) return expert;

    const matchingExpert = await client.query(
      'SELECT 1 FROM experts WHERE lower(specialty) = lower($1) LIMIT 1',
      [topic],
    );
    if (matchingExpert.rowCount === 0) {
      throw new NotFoundError('EXPERT_NOT_FOUND', 'No expert matches the requested topic');
    }
    throw new ConflictError(
      'EXPERT_HAS_OPEN_CALL',
      'All experts matching the requested topic already have an open call',
    );
  }
}

function requireText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) throw new InputError('VALIDATION_ERROR', `${field} must not be blank`);
  return normalized;
}

function toExpert(row: ExpertRow): Expert {
  return { id: row.id, name: row.name, specialty: row.specialty };
}

function isUniqueViolation(error: unknown): error is { code: '23505' } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}
