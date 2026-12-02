/**
 * deskcut-mcp: the small program an AI app starts to talk to DeskCut.
 * It speaks MCP on standard input/output and forwards requests to the running app.
 * Started as `DeskCut --(node mode)-- mcp.js` with DESKCUT_BRIDGE and DESKCUT_KEY set.
 * Anything written to standard output must be protocol messages; logs go to standard error.
 */
import { createInterface } from 'node:readline';
import { BridgeClient } from './BridgeClient';
import { McpServer, type JsonRpcMessage } from './McpServer';

const HELLO_EVERY_MS = 20_000;
const VERSION = '0.1.0';

const bridge = new BridgeClient(process.env['DESKCUT_BRIDGE'] ?? '', process.env['DESKCUT_KEY'] ?? '');
const send = (message: JsonRpcMessage): void => {
  process.stdout.write(`${JSON.stringify(message)}\n`);
};

const server = new McpServer({
  send,
  version: VERSION,
  call: (method, params) => bridge.call(method, params),
  onReady: (client) => {
    // Lets the app show "connected" while the AI app is running, even between requests.
    const hello = (): void => void bridge.call('hello', { client }).catch(() => undefined);
    hello();
    setInterval(hello, HELLO_EVERY_MS).unref();
  },
});

const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  if (!line.trim()) return;
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  server.handle(message).catch((error: unknown) => process.stderr.write(`deskcut-mcp: ${String(error)}\n`));
});
lines.on('close', () => process.exit(0));
