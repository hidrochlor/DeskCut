import type { ChatUsage } from '@shared/chat/chat';
import type { ToolContent } from '../bridge/AiTools';
import {
  ChatError,
  type ChatBlock,
  type ChatClient,
  type ChatReply,
  type ChatRequest,
  type ChatStop,
  type FetchLike,
} from './chatTypes';

const API = 'https://api.anthropic.com/v1';
const VERSION = '2023-06-01';

type Json = Record<string, unknown>;

/**
 * The Anthropic Messages API over plain HTTPS (no extra library): streamed replies with tools.
 * The system prompt and the tool list are marked for the provider's prompt cache, so each
 * round of tool calls only pays full price for what's new.
 */
export class AnthropicClient implements ChatClient {
  constructor(private readonly fetch: FetchLike) {}

  async check(key: string): Promise<void> {
    const res = await this.call(`${API}/models?limit=1`, { method: 'GET', headers: this.headers(key) });
    if (!res.ok) throw await refusal(res);
  }

  async send(
    key: string,
    request: ChatRequest,
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<ChatReply> {
    const tools = request.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
    }));
    const last = tools.at(-1);
    if (last) Object.assign(last, { cache_control: { type: 'ephemeral' } });
    const body = {
      model: request.model,
      max_tokens: request.maxTokens,
      stream: true,
      system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
      tools,
      messages: request.messages.map((m) => ({ role: m.role, content: m.content.map(toApi) })),
    };
    const res = await this.call(`${API}/messages`, {
      method: 'POST',
      headers: { ...this.headers(key), 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok || !res.body) throw await refusal(res);
    return readStream(res.body, onText);
  }

  private headers(key: string): Record<string, string> {
    return { 'x-api-key': key, 'anthropic-version': VERSION };
  }

  private async call(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetch(url, init);
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new ChatError("Couldn't reach the AI service. Check the internet connection.");
    }
  }
}

function toApi(block: ChatBlock): Json {
  if (block.type !== 'tool_result') return block;
  return {
    type: 'tool_result',
    tool_use_id: block.toolUseId,
    content: block.content.map((c: ToolContent) =>
      c.type === 'text'
        ? c
        : { type: 'image', source: { type: 'base64', media_type: c.mimeType, data: c.data } },
    ),
    ...(block.isError ? { is_error: true } : {}),
  };
}

/** Turns an error response into a sentence the creator can act on. */
async function refusal(res: Response): Promise<ChatError> {
  let detail = '';
  try {
    const body = (await res.json()) as { error?: { message?: unknown } };
    if (typeof body.error?.message === 'string') detail = body.error.message;
  } catch {
    // No readable body.
  }
  const say = (text: string): ChatError => new ChatError(text, res.status);
  if (res.status === 401 || res.status === 403) return say('The key was refused. Check it in Settings → AI.');
  if (res.status === 429)
    return say('Too many requests for this key right now. Wait a moment and try again.');
  if (res.status === 529 || res.status === 503)
    return say('The AI service is busy right now. Try again in a minute.');
  if (/credit|billing|balance/i.test(detail))
    return say('Your account with the AI service is out of credit. Top it up on their website.');
  return say(detail ? `The AI service said: ${detail}` : `The AI service answered with error ${res.status}.`);
}

/** Reads the server-sent events of one streamed reply. */
export async function readStream(
  body: ReadableStream<Uint8Array>,
  onText: (text: string) => void,
): Promise<ChatReply> {
  const blocks: Array<ChatBlock & { json?: string }> = [];
  const usage: ChatUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let stop: ChatStop = 'other';
  const decoder = new TextDecoder();
  let buffer = '';

  const handle = (data: Json): void => {
    switch (data['type']) {
      case 'message_start': {
        const u = ((data['message'] as Json | undefined)?.['usage'] ?? {}) as Json;
        readUsage(u, usage);
        break;
      }
      case 'content_block_start': {
        const b = (data['content_block'] ?? {}) as Json;
        const index = Number(data['index']);
        if (b['type'] === 'text') blocks[index] = { type: 'text', text: '' };
        else if (b['type'] === 'tool_use')
          blocks[index] = {
            type: 'tool_use',
            id: String(b['id']),
            name: String(b['name']),
            input: {},
            json: '',
          };
        break;
      }
      case 'content_block_delta': {
        const block = blocks[Number(data['index'])];
        const d = (data['delta'] ?? {}) as Json;
        if (block?.type === 'text' && d['type'] === 'text_delta' && typeof d['text'] === 'string') {
          block.text += d['text'];
          onText(d['text']);
        } else if (block?.type === 'tool_use' && d['type'] === 'input_json_delta') {
          block.json = (block.json ?? '') + String(d['partial_json'] ?? '');
        }
        break;
      }
      case 'content_block_stop': {
        const block = blocks[Number(data['index'])];
        if (block?.type === 'tool_use') {
          try {
            block.input = block.json ? (JSON.parse(block.json) as Record<string, unknown>) : {};
          } catch {
            block.input = {};
          }
          delete block.json;
        }
        break;
      }
      case 'message_delta': {
        const reason = ((data['delta'] ?? {}) as Json)['stop_reason'];
        stop = reason === 'end_turn' || reason === 'tool_use' || reason === 'max_tokens' ? reason : 'other';
        readUsage((data['usage'] ?? {}) as Json, usage);
        break;
      }
      case 'error': {
        const message = ((data['error'] ?? {}) as Json)['message'];
        throw new ChatError(
          typeof message === 'string'
            ? `The AI service said: ${message}`
            : 'The AI service stopped the reply.',
        );
      }
    }
  };

  const reader = body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const event = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const data = event
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('');
      if (!data) continue;
      let parsed: Json;
      try {
        parsed = JSON.parse(data) as Json;
      } catch {
        continue;
      }
      handle(parsed);
    }
    if (done) break;
  }
  return { content: blocks.filter(Boolean).map(({ json: _json, ...b }) => b as ChatBlock), stop, usage };
}

function readUsage(u: Json, usage: ChatUsage): void {
  const n = (key: string): number | null => (typeof u[key] === 'number' ? (u[key] as number) : null);
  usage.input = n('input_tokens') ?? usage.input;
  usage.output = n('output_tokens') ?? usage.output;
  usage.cacheRead = n('cache_read_input_tokens') ?? usage.cacheRead;
  usage.cacheWrite = n('cache_creation_input_tokens') ?? usage.cacheWrite;
}
