import { RESOURCES, SERVER_INSTRUCTIONS, TOOLS } from '@shared/mcp/tools';

/**
 * The MCP side of DeskCut, as the AI app sees it: JSON-RPC 2.0 messages for
 * initialize, tools/list, tools/call, resources/list, resources/read and ping.
 * Tool calls are forwarded to the running DeskCut app; the tool list works even while it's closed.
 */

export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;

export interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface McpServerDeps {
  send(message: JsonRpcMessage): void;
  /** Forwards a request to the app. Rejects when the app can't be reached. */
  call(method: string, params: Record<string, unknown>): Promise<unknown>;
  version: string;
  /** Called once the AI app has introduced itself. */
  onReady?(client: string | null): void;
}

export class McpServer {
  private client: string | null = null;

  constructor(private readonly deps: McpServerDeps) {}

  get clientName(): string | null {
    return this.client;
  }

  async handle(raw: unknown): Promise<void> {
    if (Array.isArray(raw)) {
      for (const m of raw) await this.handle(m);
      return;
    }
    const message = raw as JsonRpcMessage;
    if (!message || typeof message !== 'object' || typeof message.method !== 'string') return;
    const { id, method } = message;
    const params = (message.params ?? {}) as Record<string, unknown>;
    const isRequest = id !== undefined && id !== null;

    try {
      const result = await this.dispatch(method, params);
      if (isRequest && result !== NOTIFICATION) this.deps.send({ jsonrpc: '2.0', id, result });
    } catch (error) {
      if (!isRequest) return;
      const code = error instanceof RpcError ? error.code : -32603;
      this.deps.send({
        jsonrpc: '2.0',
        id,
        error: { code, message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private async dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case 'initialize': {
        const asked = typeof params['protocolVersion'] === 'string' ? params['protocolVersion'] : '';
        const info = params['clientInfo'] as { name?: unknown } | undefined;
        this.client = typeof info?.name === 'string' ? info.name : null;
        return {
          protocolVersion: (PROTOCOL_VERSIONS as readonly string[]).includes(asked)
            ? asked
            : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
          serverInfo: { name: 'deskcut', title: 'DeskCut', version: this.deps.version },
          instructions: SERVER_INSTRUCTIONS,
        };
      }
      case 'notifications/initialized':
        this.deps.onReady?.(this.client);
        return NOTIFICATION;
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: TOOLS };
      case 'tools/call': {
        const name = params['name'];
        if (typeof name !== 'string' || !TOOLS.some((t) => t.name === name)) {
          throw new RpcError(-32602, `Unknown tool: ${String(name)}`);
        }
        try {
          return await this.deps.call('call_tool', {
            name,
            arguments: params['arguments'] ?? {},
            client: this.client,
          });
        } catch (error) {
          // Shown to the model, so it can tell the user what to do.
          return { content: [{ type: 'text', text: messageOf(error) }], isError: true };
        }
      }
      case 'resources/list':
        return { resources: RESOURCES };
      case 'resources/templates/list':
        return { resourceTemplates: [] };
      case 'resources/read': {
        const uri = params['uri'];
        if (typeof uri !== 'string' || !RESOURCES.some((r) => r.uri === uri)) {
          throw new RpcError(-32002, `Resource not found: ${String(uri)}`);
        }
        const content = await this.deps
          .call('read_resource', { uri, client: this.client })
          .catch((error: unknown) => {
            throw new RpcError(-32603, messageOf(error));
          });
        return { contents: [content] };
      }
      default:
        if (method.startsWith('notifications/')) return NOTIFICATION;
        throw new RpcError(-32601, `Method not found: ${method}`);
    }
  }
}

const NOTIFICATION = Symbol('notification');

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
