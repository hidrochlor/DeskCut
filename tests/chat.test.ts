// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  CHAT_CLIENT,
  PROVIDER_MODELS,
  costOf,
  formatCost,
  messageText,
  type ChatEvent,
} from '@shared/chat/chat';
import { activeVersion, createProject } from '@shared/project/createProject';
import { TOOLS } from '@shared/mcp/tools';
import type { Proposal } from '@shared/types/proposals';
import { AnthropicClient, readStream } from '../src/main/chat/AnthropicClient';
import { ChatKeyStore, type KeyCipher } from '../src/main/chat/ChatKeyStore';
import { CHAT_TOOLS, ChatService, MAX_ROUNDS } from '../src/main/chat/ChatService';
import type { ChatClient, ChatReply, ChatRequest } from '../src/main/chat/chatTypes';
import type { ToolResult } from '../src/main/bridge/AiTools';
import { applyChatEvent, chatFailed, chatSent, emptyChat, tagsFor } from '@renderer/chat/chatState';

/** Reversible stand-in for the OS key store. */
const cipher = (available = true): KeyCipher => ({
  available: () => available,
  encrypt: (t) => Buffer.from(`enc:${t}`),
  decrypt: (b) => {
    const s = b.toString();
    if (!s.startsWith('enc:')) throw new Error('not ours');
    return s.slice(4);
  },
});

const usage = { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 };

function sse(events: object[], cut = 7): ReadableStream<Uint8Array> {
  const text = events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join('');
  const bytes = new TextEncoder().encode(text);
  // Cut into odd pieces, like the network does.
  return new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += cut) c.enqueue(bytes.slice(i, i + cut));
      c.close();
    },
  });
}

describe('chat prices and messages', () => {
  it('prices a call from its tokens, with the long-prompt and cache rates', () => {
    const balanced = PROVIDER_MODELS.anthropic.balanced.price;
    expect(costOf(balanced, { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 })).toBeCloseTo(2);
    expect(costOf(balanced, { input: 0, output: 100_000, cacheRead: 0, cacheWrite: 0 })).toBeCloseTo(1);
    expect(
      costOf(balanced, { input: 0, output: 0, cacheRead: 1_000_000, cacheWrite: 1_000_000 }),
    ).toBeCloseTo(0.1 + 2.5);
    const fast = PROVIDER_MODELS.anthropic.fast.price;
    expect(costOf(fast, { input: 50_000, output: 0, cacheRead: 0, cacheWrite: 0 })).toBeCloseTo(0.005);
    // Over 100k prompt tokens the whole call is billed at the long rate.
    expect(costOf(fast, { input: 200_000, output: 0, cacheRead: 0, cacheWrite: 0 })).toBeCloseTo(0.1);
    expect(formatCost(0)).toBe('$0.00');
    expect(formatCost(0.004)).toBe('< $0.01');
    expect(formatCost(0.0412)).toBe('≈ $0.04');
  });

  it('adds tagged clips under the message', () => {
    expect(messageText(' Cut this ', [])).toBe('Cut this');
    expect(messageText('Cut this', [{ label: 'Rec · 0:01–0:05', detail: 'clip "c1"' }])).toBe(
      'Cut this\n\nTagged in DeskCut:\n- Rec · 0:01–0:05: clip "c1"',
    );
  });
});

describe('AnthropicClient', () => {
  it('reads a streamed reply with text, a tool call and usage', async () => {
    const texts: string[] = [];
    const reply = await readStream(
      sse([
        {
          type: 'message_start',
          message: { usage: { input_tokens: 12, cache_read_input_tokens: 900, output_tokens: 1 } },
        },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Looking ' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'now.' } },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'tool_use', id: 'tu_1', name: 'get_timeline', input: {} },
        },
        { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"ver' } },
        {
          type: 'content_block_delta',
          index: 1,
          delta: { type: 'input_json_delta', partial_json: 'sion":"Full cut"}' },
        },
        { type: 'content_block_stop', index: 1 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 40 } },
        { type: 'message_stop' },
      ]),
      (t) => texts.push(t),
    );
    expect(texts.join('')).toBe('Looking now.');
    expect(reply.stop).toBe('tool_use');
    expect(reply.usage).toEqual({ input: 12, output: 40, cacheRead: 900, cacheWrite: 0 });
    expect(reply.content).toEqual([
      { type: 'text', text: 'Looking now.' },
      { type: 'tool_use', id: 'tu_1', name: 'get_timeline', input: { version: 'Full cut' } },
    ]);
  });

  it('sends tools, cache marks and frames in the provider format', async () => {
    const fetch = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(
          sse([{ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }]),
          {
            status: 200,
          },
        ),
    );
    const client = new AnthropicClient(fetch);
    await client.send(
      'sk-test',
      {
        model: 'claude-sonnet-5-5',
        system: 'Be brief.',
        tools: TOOLS.slice(0, 2),
        maxTokens: 100,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                toolUseId: 'tu_1',
                content: [{ type: 'image', data: 'AAAA', mimeType: 'image/jpeg' }],
                isError: true,
              },
            ],
          },
        ],
      },
      () => undefined,
      new AbortController().signal,
    );
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-test');
    const body = JSON.parse(String(init.body)) as {
      stream: boolean;
      system: Array<{ cache_control?: unknown }>;
      tools: Array<{ input_schema: unknown; cache_control?: unknown }>;
      messages: Array<{ content: unknown[] }>;
    };
    expect(body.stream).toBe(true);
    expect(body.system[0]!.cache_control).toEqual({ type: 'ephemeral' });
    expect(body.tools[0]!.input_schema).toEqual(TOOLS[0]!.inputSchema);
    expect(body.tools[1]!.cache_control).toEqual({ type: 'ephemeral' });
    expect(body.messages[0]!.content[0]).toEqual({
      type: 'tool_result',
      tool_use_id: 'tu_1',
      content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } }],
      is_error: true,
    });
  });

  it('turns refusals into sentences the creator can act on', async () => {
    const answer = (status: number, message = '') =>
      new AnthropicClient(async () => new Response(JSON.stringify({ error: { message } }), { status }));
    await expect(answer(401).check('bad')).rejects.toThrow('The key was refused. Check it in Settings → AI.');
    await expect(answer(400, 'Your credit balance is too low').check('k')).rejects.toThrow('out of credit');
    await expect(answer(529).check('k')).rejects.toThrow('busy');
    const offline = new AnthropicClient(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(offline.check('k')).rejects.toThrow("Couldn't reach the AI service");
  });
});

describe('ChatKeyStore', () => {
  const file = () => join(mkdtempSync(join(tmpdir(), 'dc-chat-')), 'chat-key.json');

  it('keeps the key encrypted and only tells the UI its last four characters', () => {
    const path = file();
    const keys = new ChatKeyStore(path, cipher());
    expect(keys.info()).toEqual({ provider: null, saved: false, ending: null, canSave: true });
    expect(keys.set('anthropic', '  sk-ant-secret-WXYZ ')).toEqual({
      provider: 'anthropic',
      saved: true,
      ending: 'WXYZ',
      canSave: true,
    });
    expect(keys.get()).toEqual({ provider: 'anthropic', key: 'sk-ant-secret-WXYZ' });
    expect(JSON.stringify(keys.info())).not.toContain('secret');
    expect(new ChatKeyStore(path, cipher()).get()?.key).toBe('sk-ant-secret-WXYZ');
    expect(keys.clear().saved).toBe(false);
  });

  it("won't save without encryption, and ignores a key it can't read", () => {
    expect(() => new ChatKeyStore(file(), cipher(false)).set('anthropic', 'sk')).toThrow("won't save");
    const path = file();
    writeFileSync(
      path,
      JSON.stringify({ provider: 'anthropic', key: Buffer.from('plain').toString('base64') }),
    );
    expect(new ChatKeyStore(path, cipher()).get()).toBeNull();
  });
});

/** A provider that answers from a script: one reply per call. */
function scripted(replies: Array<ChatReply | Error>): ChatClient & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  return {
    requests,
    check: async () => undefined,
    send: async (_key, request, onText, signal) => {
      requests.push(structuredClone(request) as ChatRequest);
      if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      const next = replies.shift() ?? { content: [{ type: 'text', text: 'Done.' }], stop: 'end_turn', usage };
      if (next instanceof Error) throw next;
      for (const b of next.content) if (b.type === 'text') onText(b.text);
      return next;
    },
  };
}

function chatWith(client: ChatClient, onTool?: (name: string, service: ChatService) => ToolResult) {
  const events: ChatEvent[] = [];
  const calls: Array<{ name: string; args: Record<string, unknown>; client: string | null }> = [];
  const service: ChatService = new ChatService({
    keys: { get: () => ({ provider: 'anthropic', key: 'sk-test' }) },
    clients: { anthropic: client },
    tools: {
      call: async (name, args, c) => {
        calls.push({ name, args, client: c });
        return onTool?.(name, service) ?? { content: [{ type: 'text', text: '{}' }] };
      },
      read: (uri) => ({ text: `resource ${uri}` }),
    },
    emit: (e) => events.push(e),
    now: (() => {
      let t = 0;
      return () => (t += 500);
    })(),
  });
  return { service, events, calls };
}

describe('ChatService', () => {
  it('runs the tools the model asks for, shows each as a step and links its proposals', async () => {
    const client = scripted([
      {
        content: [
          { type: 'text', text: 'Let me look.' },
          { type: 'tool_use', id: 't1', name: 'get_timeline', input: {} },
          { type: 'tool_use', id: 't2', name: 'propose_edits', input: { summary: 'Tighter' } },
        ],
        stop: 'tool_use',
        usage,
      },
      { content: [{ type: 'text', text: ' Sent 1 change for review.' }], stop: 'end_turn', usage },
    ]);
    const { service, events, calls } = chatWith(client, (name, s) => {
      if (name === 'get_timeline') s.noteLog('Read the timeline');
      if (name === 'propose_edits') s.noteProposal({ id: 'prop_9', client: CHAT_CLIENT } as Proposal);
      return { content: [{ type: 'text', text: 'ok' }] };
    });
    await service.send({ text: 'Cut the slow parts', tags: [], model: 'balanced' });

    expect(calls.map((c) => [c.name, c.client])).toEqual([
      ['get_timeline', CHAT_CLIENT],
      ['propose_edits', CHAT_CLIENT],
    ]);
    const turn = events[0]!.turn;
    expect(events.every((e) => e.turn === turn)).toBe(true);
    expect(events.filter((e) => e.kind === 'step').map((e) => (e as { text: string }).text)).toEqual([
      'Read the timeline',
      // propose_edits wrote no line here, so its title stands in.
      TOOLS.find((t) => t.name === 'propose_edits')!.title,
    ]);
    expect(events.find((e) => e.kind === 'proposal')).toMatchObject({ proposalId: 'prop_9' });
    const done = events.at(-1)!;
    expect(done.kind).toBe('done');
    expect((done as { cost: number }).cost).toBeCloseTo(
      2 * costOf(PROVIDER_MODELS.anthropic.balanced.price, usage),
    );

    // The second call carried the tool results; the tool list and instructions are the chat's.
    const second = client.requests[1]!;
    expect(second.model).toBe('claude-sonnet-5-5');
    expect(second.tools.map((t) => t.name)).toEqual(CHAT_TOOLS.map((t) => t.name));
    expect(second.system).toContain('inside DeskCut');
    expect(second.messages.at(-1)!.content.map((b) => b.type)).toEqual(['tool_result', 'tool_result']);
    expect(service.busy).toBe(false);
  });

  it('reads resources itself and keeps steps out of the MCP activity list only while it runs a tool', async () => {
    const client = scripted([
      {
        content: [{ type: 'tool_use', id: 't1', name: 'read_resource', input: { uri: 'deskcut://recipes' } }],
        stop: 'tool_use',
        usage,
      },
    ]);
    const { service, calls } = chatWith(client);
    expect(service.noteLog('Read the timeline')).toBe(false);
    await service.send({ text: 'Show recipes', tags: [], model: 'fast' });
    expect(calls).toEqual([]);
    const result = client.requests[1]!.messages.at(-1)!.content[0]!;
    expect(result).toMatchObject({
      type: 'tool_result',
      content: [{ type: 'text', text: 'resource deskcut://recipes' }],
    });
  });

  it('reports errors in plain words and forgets the failed exchange', async () => {
    const client = scripted([new Error('The key was refused. Check it in Settings → AI.')]);
    const { service, events } = chatWith(client);
    await service.send({ text: 'Hi', tags: [], model: 'best' });
    expect(events.at(-1)).toMatchObject({
      kind: 'error',
      message: 'The key was refused. Check it in Settings → AI.',
    });
    await service.send({ text: 'Hi again', tags: [], model: 'best' });
    // The failed "Hi" is gone: the conversation starts again from the new message.
    expect(client.requests[1]!.messages).toHaveLength(1);
    expect(client.requests[1]!.messages[0]!.content[0]).toEqual({ type: 'text', text: 'Hi again' });
  });

  it('stops a reply, refuses a second message while busy, and needs a key', async () => {
    let release!: () => void;
    const client: ChatClient = {
      check: async () => undefined,
      send: (_k, _r, _t, signal) =>
        new Promise((_resolve, reject) => {
          release = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          signal.addEventListener('abort', () => release());
        }),
    };
    const { service, events } = chatWith(client);
    const running = service.send({ text: 'Long job', tags: [], model: 'balanced' });
    await expect(service.send({ text: 'Another', tags: [], model: 'balanced' })).rejects.toThrow(
      'still answering',
    );
    service.stop();
    await running;
    expect(events.at(-1)?.kind).toBe('stopped');

    const noKey = new ChatService({
      keys: { get: () => null },
      clients: { anthropic: client },
      tools: { call: vi.fn(), read: vi.fn() },
      emit: vi.fn(),
    });
    await expect(noKey.send({ text: 'Hi', tags: [], model: 'fast' })).rejects.toThrow('Settings → AI');
  });

  it('stops after too many tool rounds', async () => {
    const loop: ChatReply = {
      content: [{ type: 'tool_use', id: 't', name: 'get_project', input: {} }],
      stop: 'tool_use',
      usage,
    };
    const client = scripted(Array.from({ length: MAX_ROUNDS + 2 }, () => structuredClone(loop)));
    const { service, events } = chatWith(client);
    await service.send({ text: 'Go', tags: [], model: 'fast' });
    expect(client.requests).toHaveLength(MAX_ROUNDS);
    expect(events.at(-1)).toMatchObject({ kind: 'error' });
  });

  it('drops frames from earlier turns so they are not paid for again', async () => {
    const client = scripted([
      { content: [{ type: 'tool_use', id: 't1', name: 'get_frames', input: {} }], stop: 'tool_use', usage },
    ]);
    const { service } = chatWith(client, () => ({
      content: [
        { type: 'text', text: 'two frames' },
        { type: 'image', data: 'AAAA', mimeType: 'image/jpeg' },
        { type: 'image', data: 'BBBB', mimeType: 'image/jpeg' },
      ],
    }));
    await service.send({ text: 'Look', tags: [], model: 'fast' });
    // This turn's second call still had the pictures…
    expect(client.requests[1]!.messages.at(-1)!.content[0]).toMatchObject({
      content: [{ type: 'text' }, { type: 'image' }, { type: 'image' }],
    });
    await service.send({ text: 'And now?', tags: [], model: 'fast' });
    // …the next message's call has a note in their place.
    expect(client.requests[2]!.messages[2]!.content[0]).toMatchObject({
      content: [
        { type: 'text', text: 'two frames' },
        { type: 'text', text: '[2 frames shown earlier]' },
      ],
    });
  });
});

describe('chat state in the UI', () => {
  it('fills in the reply as events arrive and adds up the cost', () => {
    let chat = { ...emptyChat(), tags: [{ label: 'Rec · 0:01–0:02', detail: 'clip "c1"' }] };
    chat = chatSent(chat, 'Cut it', 'm1');
    expect(chat.busy).toBe(true);
    expect(chat.tags).toEqual([]);
    expect(chat.messages[0]).toMatchObject({
      role: 'you',
      text: 'Cut it',
      tags: [{ label: 'Rec · 0:01–0:02' }],
    });
    chat = applyChatEvent(chat, { kind: 'step', turn: 't1', text: 'Read the timeline' });
    chat = applyChatEvent(chat, { kind: 'text', turn: 't1', text: 'Sent ' });
    chat = applyChatEvent(chat, { kind: 'text', turn: 't1', text: 'it.' });
    chat = applyChatEvent(chat, { kind: 'proposal', turn: 't1', proposalId: 'p1' });
    chat = applyChatEvent(chat, { kind: 'done', turn: 't1', cost: 0.02, ms: 4000 });
    expect(chat.messages[1]).toMatchObject({
      id: 't1',
      role: 'ai',
      text: 'Sent it.',
      steps: ['Read the timeline'],
      proposals: ['p1'],
      state: 'done',
      ms: 4000,
    });
    expect(chat.busy).toBe(false);
    expect(chat.cost).toBeCloseTo(0.02);
    // An event for a reply that isn't there is ignored.
    expect(applyChatEvent(chat, { kind: 'text', turn: 'nope', text: 'x' })).toBe(chat);
  });

  it('shows a failed send on the waiting reply', () => {
    const chat = chatFailed(chatSent(emptyChat(), 'Hi', 'm1'), 'Add your API key in Settings → AI first.');
    expect(chat.busy).toBe(false);
    expect(chat.messages[1]).toMatchObject({
      state: 'error',
      error: 'Add your API key in Settings → AI first.',
    });
  });

  it('tags the selected clips with their ids and times, or the playhead', () => {
    const project = createProject('Ep');
    project.media.push({ id: 'm1', path: 'C:\\Rec\\Recording_1.mp4', name: 'Recording_1.mp4' } as never);
    const version = activeVersion(project);
    const row = version.rows.find((r) => r.kind === 'video')!;
    row.clips.push({ id: 'c1', mediaId: 'm1', startSec: 65, inSec: 10, outSec: 25 });
    const [tag] = tagsFor(project, version, ['c1'], 0);
    expect(tag!.label).toBe('Recording_1 · 1:05–1:20');
    expect(tag!.detail).toContain('clip "c1"');
    expect(tag!.detail).toContain(`row id "${row.id}"`);
    expect(tag!.detail).toContain('65–80 s on the timeline');
    expect(tagsFor(project, version, [], 73.2)).toEqual([
      { label: 'Playhead · 1:13', detail: 'the moment at 73.2 s on the timeline' },
    ]);
  });
});
