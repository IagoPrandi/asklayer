import type { PaymentSummary } from '../payments/service.js';
export type CallStatus = 'open' | 'answered' | 'closed' | 'awaiting_deposit';
export type MessageAuthor = 'user' | 'expert';

export interface Expert {
  id: string;
  name: string;
  specialty: string;
}

export interface CallMessage {
  id: string;
  author: MessageAuthor;
  content: string;
  createdAt: string;
}

export interface ExpertCallMessage extends CallMessage {
  author: 'expert';
  round?: number;
  replyTo: {
    messageId: string;
    content: string;
    kind: 'initial_question' | 'follow_up';
  } | null;
}

export interface CallSummary {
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
