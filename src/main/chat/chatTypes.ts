import type { ChatUsage } from '@shared/chat/chat';
import type { ToolDefinition } from '@shared/mcp/tools';
import type { ToolContent } from '../bridge/AiTools';

/** One piece of a chat message, kept in the conversation (provider-neutral). */
export type ChatBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; toolUseId: string; content: ToolContent[]; isError?: boolean };

export interface ChatTurnMessage {
  role: 'user' | 'assistant';
  content: ChatBlock[];
}

export interface ChatRequest {
  /** The provider's model id. */
  model: string;
  system: string;
  tools: readonly ToolDefinition[];
  messages: readonly ChatTurnMessage[];
  maxTokens: number;
}

export type ChatStop = 'end_turn' | 'tool_use' | 'max_tokens' | 'other';

export interface ChatReply {
  content: ChatBlock[];
  stop: ChatStop;
  usage: ChatUsage;
}

/** Talks to one provider. Streams text as it arrives. */
export interface ChatClient {
  send(
    key: string,
    request: ChatRequest,
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<ChatReply>;
  /** Resolves when the key works; rejects with a reason the creator can act on. */
  check(key: string): Promise<void>;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** A refusal from the provider, already worded for the creator. */
export class ChatError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}
