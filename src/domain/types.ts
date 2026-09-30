export type CallStatus = 'open' | 'answered' | 'closed';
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
  replyTo: {
    messageId: string;
    content: string;
    kind: 'initial_question' | 'follow_up';
  } | null;
}

export interface CallSummary {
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
