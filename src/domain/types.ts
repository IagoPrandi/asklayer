import type { PaymentSummary } from '../payments/service.js';
import type { PublicExpert } from '../preferences/domain.js';
export type CallStatus = 'open' | 'answered' | 'closed' | 'awaiting_deposit';
export type MessageAuthor = 'user' | 'expert';

/** Always produced by `presentExpert`; `name` and `contact` exist only when disclosed. */
export type Expert = PublicExpert;

export interface CallMessage {
  id: string;
  author: MessageAuthor;
  content: string;
  createdAt: string;
}

export interface ExpertCallMessage extends CallMessage {
  version:number;
  author: 'expert';
  billing: 'free' | 'paid';
  round?: number;
  /** Only on an answer longer than one part (PRD-27 §5.3): this read returns part `part` of `partCount`; `hasMore` says to read again. */
  part?: number;
  partCount?: number;
  hasMore?: boolean;
  replyTo: {
    messageId: string;
    content: string;
    kind: 'initial_question' | 'follow_up';
  } | null;
}

export interface CallSummary {
  warning?: string;
  expertSession?: {state:'awaiting_acceptance'|'active'|'ended';invitationExpiresAt:string|null;responseDeadlineAt:string|null;
    /** `drafting`: the specialist has written something not yet sent. Never the content (D-E27-4). */
    activity?:'idle'|'drafting'|'ended';draftParts?:number};
  deliveryStatus?: 'pending' | 'delivered' | 'delivery_unknown';
  billing: 'free' | 'paid';
  payment?: PaymentSummary;
  callId: string;
  status: CallStatus;
  expert: Expert;
}

export interface CallAnswer extends CallSummary {
  originalQuestion: string;
  topic: string;
  createdAt: string;
  messages: ExpertCallMessage[];
}
