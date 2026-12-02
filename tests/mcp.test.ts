// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiEvent } from '@shared/ipc';
import { TOOLS } from '@shared/mcp/tools';
import { addToApp, listApps, setupText, type McpLaunch } from '../src/main/bridge/aiApps';
import { AiLink, CONNECTED_FOR_MS } from '../src/main/bridge/AiLink';
import { BridgeServer } from '../src/main/bridge/BridgeServer';
import { makeKey } from '../src/main/settings/SettingsStore';
import { APP_CLOSED, BridgeClient } from '../src/mcp/BridgeClient';
import { McpServer, type JsonRpcMessage } from '../src/mcp/McpServer';

const temp = (): string => mkdtempSync(join(tmpdir(), 'deskcut-mcp-'));

function server(call: (method: string, params: Record<string, unknown>) => Promise<unknown>) {
  const sent: JsonRpcMessage[] = [];
  const onReady = vi.fn();
  const mcp = new McpServer({ send: (m) => sent.push(m), call, version: '0.1.0', onReady });
  return { mcp, sent, onReady };
}

describe('MCP protocol', () => {
  it('introduces itself, agreeing on a protocol version', async () => {
    const { mcp, sent, onReady } = server(async () => ({}));
    await mcp.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', clientInfo: { name: 'Some AI app' }, capabilities: {} },
    });
    expect(sent[0]).toMatchObject({
      id: 1,
      result: {
        protocolVersion: '2025-03-26',
        serverInfo: { name: 'deskcut' },
        capabilities: { tools: {}, resources: {} },
      },
    });
    await mcp.handle({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '1999-01-01' },
    });
    expect((sent[1]!.result as { protocolVersion: string }).protocolVersion).toBe('2025-06-18');
    await mcp.handle({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(onReady).toHaveBeenCalledWith(null);
    expect(sent).toHaveLength(2); // notifications get no reply
  });

  it('lists tools and resources without the app running', async () => {
    const { mcp, sent } = server(async () => {
      throw new Error(APP_CLOSED);
    });
    await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'resources/list' });
    expect((sent[0]!.result as { tools: unknown[] }).tools).toHaveLength(TOOLS.length);
    expect((sent[1]!.result as { resources: Array<{ uri: string }> }).resources.map((r) => r.uri)).toContain(
      'deskcut://project',
    );
    for (const tool of TOOLS) expect(tool.inputSchema.type).toBe('object');
  });

  it('forwards tool calls; a closed app becomes a readable tool error', async () => {
    const call = vi.fn(async () => ({ content: [{ type: 'text', text: '{"name":"Ep. 12"}' }] }));
    const { mcp, sent } = server(call);
    await mcp.handle({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'get_project', arguments: {} },
    });
    expect(call).toHaveBeenCalledWith('call_tool', { name: 'get_project', arguments: {}, client: null });
    expect(sent[0]).toMatchObject({ id: 7, result: { content: [{ type: 'text' }] } });

    const closed = server(async () => {
      throw new Error(APP_CLOSED);
    });
    await closed.mcp.handle({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'get_timeline' },
    });
    expect(closed.sent[0]!.result).toEqual({ content: [{ type: 'text', text: APP_CLOSED }], isError: true });
  });

  it('answers unknown methods and tools with JSON-RPC errors', async () => {
    const { mcp, sent } = server(async () => ({}));
    await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'prompts/list' });
    await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'delete_everything' } });
    expect(sent[0]!.error?.code).toBe(-32601);
    expect(sent[1]!.error?.code).toBe(-32602);
  });
});

describe('bridge between the MCP program and the app', () => {
  let bridge: BridgeServer | null = null;
  afterEach(() => bridge?.stop());

  it('only answers requests with the key, never web pages', async () => {
    const dir = temp();
    const file = join(dir, 'bridge.json');
    const key = makeKey();
    bridge = new BridgeServer(
      () => key,
      async (r) => ({ echo: r.method }),
      file,
    );
    const port = await bridge.start();
    expect(JSON.parse(readFileSync(file, 'utf8')).port).toBe(port);

    await expect(new BridgeClient(file, key).call('hello', {})).resolves.toEqual({ echo: 'hello' });
    await expect(new BridgeClient(file, 'dk-WRONG').call('hello', {})).rejects.toThrow(/refused the key/);
    const fromPage = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { origin: 'https://evil.example', authorization: `Bearer ${key}` },
      body: '{"method":"hello"}',
    });
    expect(fromPage.status).toBe(403);

    bridge.stop();
    bridge = null;
    expect(existsSync(file)).toBe(false);
    await expect(new BridgeClient(file, key).call('hello', {})).rejects.toThrow(APP_CLOSED);
  });
});

describe('AI app setup', () => {
  const launch: McpLaunch = {
    command: 'C:\\DeskCut\\DeskCut.exe',
    script: 'C:\\DeskCut\\mcp.js',
    bridgeFile: 'C:\\u\\bridge.json',
    key: 'dk-AAAA-BBBB-CCCC-DDDD',
  };

  it('makes keys that are hard to guess and easy to read', () => {
    expect(makeKey()).toMatch(/^dk-[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/);
    expect(makeKey()).not.toBe(makeKey());
  });

  it('adds itself to an app settings file without touching other servers, keeping a backup', () => {
    const appData = temp();
    const file = join(appData, 'Claude', 'claude_desktop_config.json');
    expect(listApps(appData, launch)[0]).toMatchObject({
      name: 'Claude Desktop',
      found: false,
      added: false,
    });
    addToApp(appData, 'claude-desktop', launch);
    const first = JSON.parse(readFileSync(file, 'utf8'));
    expect(first.mcpServers.deskcut).toEqual({
      command: launch.command,
      args: [launch.script],
      env: { ELECTRON_RUN_AS_NODE: '1', DESKCUT_BRIDGE: launch.bridgeFile, DESKCUT_KEY: launch.key },
    });

    writeFileSync(file, JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }));
    addToApp(appData, 'claude-desktop', launch);
    const merged = JSON.parse(readFileSync(file, 'utf8'));
    expect(merged.theme).toBe('dark');
    expect(Object.keys(merged.mcpServers)).toEqual(['other', 'deskcut']);
    expect(existsSync(`${file}.deskcut-backup`)).toBe(true);
    expect(listApps(appData, launch)[0]).toMatchObject({ found: true, added: true });
    expect(listApps(appData, { ...launch, key: 'dk-NEW' })[0]!.added).toBe(false);
    expect(JSON.parse(setupText(launch)).mcpServers.deskcut.env.DESKCUT_KEY).toBe(launch.key);
  });
});

describe('AI connection status', () => {
  it('connected while the AI app keeps saying hello, waiting after it goes quiet', () => {
    let now = 1_000_000;
    const events: AiEvent[] = [];
    const link = new AiLink(
      (e) => events.push(e),
      () => now,
    );
    expect(link.current().status).toBe('waiting');
    link.seen('Some AI app');
    expect(link.current()).toEqual({ status: 'connected', client: 'Some AI app' });
    expect(events.find((e) => e.type === 'activity')).toMatchObject({ text: 'Connected · Some AI app' });
    now += CONNECTED_FOR_MS + 1;
    expect(link.current().status).toBe('waiting');
    expect(events.at(-1)).toEqual({ type: 'status', status: 'waiting', client: 'Some AI app' });
  });
});

const BUILT = join(__dirname, '..', 'out', 'main', 'mcp.js');

describe.skipIf(!existsSync(BUILT))('the built MCP program, end to end', () => {
  it('talks MCP on stdin/stdout and answers from the running app', async () => {
    const { spawn } = await import('node:child_process');
    const { AiTools } = await import('../src/main/bridge/AiTools');
    const { projectWithMedia } = await import('./helpers/project');
    const dir = temp();
    const file = join(dir, 'bridge.json');
    const key = makeKey();
    const project = projectWithMedia();
    const hellos: string[] = [];
    const aiTools = new AiTools({
      ffmpeg: 'ffmpeg',
      tempDir: dir,
      snapshot: () => ({ project, folder: dir, missing: [] }),
      log: () => undefined,
      propose: () => undefined,
    });
    const bridge = new BridgeServer(
      () => key,
      async ({ method, params = {} }) => {
        if (method === 'hello') hellos.push(String(params['client']));
        if (method === 'call_tool') return aiTools.call(String(params['name']), {});
        return { ok: true };
      },
      file,
    );
    await bridge.start();
    const child = spawn(process.execPath, [BUILT], {
      env: { ...process.env, DESKCUT_BRIDGE: file, DESKCUT_KEY: key },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const replies: JsonRpcMessage[] = [];
    let buffer = '';
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) replies.push(JSON.parse(line) as JsonRpcMessage);
    });
    const send = (m: object): boolean => child.stdin.write(`${JSON.stringify(m)}\n`);
    const reply = async (id: number): Promise<JsonRpcMessage> => {
      await vi.waitFor(() => expect(replies.find((r) => r.id === id)).toBeTruthy(), { timeout: 5000 });
      return replies.find((r) => r.id === id)!;
    };
    try {
      send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'Test app', version: '1' },
        },
      });
      expect((await reply(1)).result).toMatchObject({ serverInfo: { name: 'deskcut' } });
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_project', arguments: {} } });
      const result = (await reply(2)).result as { content: Array<{ text: string }> };
      expect(JSON.parse(result.content[0]!.text)).toMatchObject({ name: 'Test', openVersion: 'Full cut' });
      await vi.waitFor(() => expect(hellos).toContain('Test app'));
    } finally {
      child.kill();
      bridge.stop();
    }
  }, 20_000);
});
