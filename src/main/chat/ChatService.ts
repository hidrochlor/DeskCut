import {
  CHAT_CLIENT,
  CHAT_INSTRUCTIONS,
  PROVIDER_MODELS,
  costOf,
  messageText,
  type ChatEvent,
  type ChatSendRequest,
  type ChatProvider,
} from '@shared/chat/chat';
import { RESOURCES, SERVER_INSTRUCTIONS, TOOLS, type ToolDefinition } from '@shared/mcp/tools';
import { createId } from '@shared/id';
import type { Proposal } from '@shared/types/proposals';
import type { ToolResult } from '../bridge/AiTools';
import type { ChatKeyStore } from './ChatKeyStore';
import { ChatError, type ChatBlock, type ChatClient, type ChatTurnMessage } from './chatTypes';

/** Tool rounds in one reply before DeskCut stops it (a safety net against loops). */
export const MAX_ROUNDS = 24;
const MAX_TOKENS = 4096;

/** MCP resources, offered to the chat model as a tool (it has no other way to read them). */
export const READ_RESOURCE_TOOL: ToolDefinition = {
  name: 'read_resource',
  title: 'Read a DeskCut resource',
  description: `Reads one of DeskCut's resources: ${RESOURCES.map((r) => `${r.uri} (${r.name})`).join(', ')}.`,
  inputSchema: {
    type: 'object',
    properties: { uri: { type: 'string', enum: RESOURCES.map((r) => r.uri) } },
    required: ['uri'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

export const CHAT_TOOLS: readonly ToolDefinition[] = [...TOOLS, READ_RESOURCE_TOOL];

export interface ChatServiceDeps {
  keys: Pick<ChatKeyStore, 'get'>;
  clients: Record<ChatProvider, ChatClient>;
  /** The same tools MCP runs, against the open project. */
  tools: {
    call(name: string, args: Record<string, unknown>, client: string | null): Promise<ToolResult>;
    read(uri: string): { text: string };
  };
  emit(event: ChatEvent): void;
  now?: () => number;
}

/**
 * The in-app chat in the main process: keeps the conversation, sends it to the provider with
 * the creator's key, runs the tools the model asks for and reports each step to the UI.
 * One reply at a time. The conversation lives while the app is open; the UI starts a new one
 * when another project opens.
 */
export class ChatService {
  private messages: ChatTurnMessage[] = [];
  private running: { turn: string; abort: AbortController; inTool: boolean; logged: boolean } | null = null;

  constructor(private readonly deps: ChatServiceDeps) {}

  get busy(): boolean {
    return this.running !== null;
  }

  /** Starts a reply. Resolves when it's finished (or stopped); progress arrives as events. */
  async send(request: ChatSendRequest): Promise<{ turn: string }> {
    if (this.running) throw new Error('Your AI is still answering. Wait, or press Stop.');
    const saved = this.deps.keys.get();
    if (!saved) throw new Error('Add your API key in Settings → AI first.');
    const text = messageText(request.text, request.tags);
    if (!text) throw new Error('Write a message first.');

    const turn = createId('turn');
    const abort = new AbortController();
    this.running = { turn, abort, inTool: false, logged: false };
    const now = this.deps.now ?? Date.now;
    const started = now();
    const model = PROVIDER_MODELS[saved.provider][request.model];
    const client = this.deps.clients[saved.provider];
    const before = this.messages.length;
    this.messages.push({ role: 'user', content: [{ type: 'text', text }] });
    let cost = 0;

    try {
      for (let round = 0; ; round++) {
        if (round >= MAX_ROUNDS)
          throw new ChatError('Stopped after too many steps in one reply. Ask again to go on.');
        const reply = await client.send(
          saved.key,
          {
            model: model.id,
            system: `${SERVER_INSTRUCTIONS}\n\n${CHAT_INSTRUCTIONS}`,
            tools: CHAT_TOOLS,
            messages: this.messages,
            maxTokens: MAX_TOKENS,
          },
          (delta) => this.deps.emit({ kind: 'text', turn, text: delta }),
          abort.signal,
        );
        cost += costOf(model.price, reply.usage);
        this.messages.push({ role: 'assistant', content: reply.content });
        const uses = reply.content.filter((b) => b.type === 'tool_use');
        if (reply.stop !== 'tool_use' || uses.length === 0) break;
        const results: ChatBlock[] = [];
        for (const use of uses) {
          if (abort.signal.aborted) throw abortError();
          results.push(await this.runTool(use.id, use.name, use.input, turn));
        }
        this.messages.push({ role: 'user', content: results });
      }
      this.deps.emit({ kind: 'done', turn, cost, ms: now() - started });
    } catch (error) {
      // Drop the half-finished exchange, so the next message starts from a valid conversation.
      this.messages.length = before;
      if (isAbort(error)) this.deps.emit({ kind: 'stopped', turn, cost });
      else
        this.deps.emit({
          kind: 'error',
          turn,
          cost,
          message: error instanceof Error ? error.message : String(error),
        });
    } finally {
      this.running = null;
      this.forgetPictures();
    }
    return { turn };
  }

  stop(): void {
    this.running?.abort.abort();
  }

  /** Starts a new conversation (and stops a reply that is running). */
  reset(): void {
    this.stop();
    this.messages = [];
  }

  /**
   * A line the tools wrote while the chat was running one. Returns true when it was the
   * chat's (then it shows as a step in the chat, not in the MCP activity list).
   */
  noteLog(text: string): boolean {
    const r = this.running;
    if (!r?.inTool) return false;
    r.logged = true;
    this.deps.emit({ kind: 'step', turn: r.turn, text });
    return true;
  }

  /** A proposal the tools handed to Review; linked to the reply when the chat made it. */
  noteProposal(proposal: Proposal): void {
    const r = this.running;
    if (r?.inTool && proposal.client === CHAT_CLIENT)
      this.deps.emit({ kind: 'proposal', turn: r.turn, proposalId: proposal.id });
  }

  private async runTool(
    id: string,
    name: string,
    input: Record<string, unknown>,
    turn: string,
  ): Promise<ChatBlock> {
    const r = this.running;
    if (r) Object.assign(r, { inTool: true, logged: false });
    try {
      let result: ToolResult;
      if (name === READ_RESOURCE_TOOL.name) {
        try {
          result = { content: [{ type: 'text', text: this.deps.tools.read(String(input['uri'])).text }] };
        } catch (error) {
          result = {
            content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
            isError: true,
          };
        }
      } else {
        result = await this.deps.tools.call(name, input, CHAT_CLIENT);
      }
      // Tools that don't write a line still show as a step.
      if (r && !r.logged) {
        const title = CHAT_TOOLS.find((t) => t.name === name)?.title ?? name;
        this.deps.emit({ kind: 'step', turn, text: result.isError ? `${title} (didn't work)` : title });
      }
      return {
        type: 'tool_result',
        toolUseId: id,
        content: result.content,
        ...(result.isError ? { isError: true } : {}),
      };
    } finally {
      if (r) r.inTool = false;
    }
  }

  /** Frames the AI already looked at are dropped from older turns: they'd be paid for again every call. */
  private forgetPictures(): void {
    for (const m of this.messages) {
      for (const b of m.content) {
        if (b.type !== 'tool_result' || !b.content.some((c) => c.type === 'image')) continue;
        const count = b.content.filter((c) => c.type === 'image').length;
        b.content = [
          ...b.content.filter((c) => c.type === 'text'),
          { type: 'text', text: `[${count} frame${count === 1 ? '' : 's'} shown earlier]` },
        ];
      }
    }
  }
}

function abortError(): Error {
  const e = new Error('Stopped');
  e.name = 'AbortError';
  return e;
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}
