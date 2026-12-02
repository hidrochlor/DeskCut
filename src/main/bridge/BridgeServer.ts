import { timingSafeEqual } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Contents of the bridge file the MCP program reads to find the app. */
export interface BridgeInfo {
  port: number;
  pid: number;
  version: 1;
}

export interface BridgeRequest {
  method: string;
  params?: Record<string, unknown>;
}

export type BridgeHandler = (request: BridgeRequest) => Promise<unknown>;

const MAX_BODY = 1_000_000;

/**
 * The app's side of the MCP connection: a small web server on this PC only (127.0.0.1).
 * The MCP program that an AI app starts sends each request here as JSON with the secret key.
 * Requests from web pages are refused (they carry an Origin header), as is anything without the key.
 */
export class BridgeServer {
  private server: Server | null = null;

  constructor(
    private readonly key: () => string,
    private readonly handle: BridgeHandler,
    private readonly bridgeFile: string,
  ) {}

  async start(): Promise<number> {
    const server = createServer((req, res) => void this.onRequest(req, res));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const port = (server.address() as AddressInfo).port;
    const info: BridgeInfo = { port, pid: process.pid, version: 1 };
    writeFileSync(this.bridgeFile, JSON.stringify(info));
    return port;
  }

  stop(): void {
    this.server?.close();
    this.server = null;
    rmSync(this.bridgeFile, { force: true });
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reply = (status: number, body: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers.origin) return reply(403, { error: 'Not available to web pages.' });
    if (req.method !== 'POST' || req.url !== '/rpc') return reply(404, { error: 'Not found.' });
    if (!this.authorised(req.headers.authorization))
      return reply(401, { error: 'Wrong or missing DeskCut key.' });

    let size = 0;
    const chunks: Buffer[] = [];
    try {
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY) return reply(413, { error: 'Request too large.' });
        chunks.push(chunk as Buffer);
      }
      const request = JSON.parse(Buffer.concat(chunks).toString('utf8')) as BridgeRequest;
      if (typeof request?.method !== 'string') return reply(400, { error: 'Expected { method, params }.' });
      reply(200, { result: await this.handle(request) });
    } catch (error) {
      reply(500, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  private authorised(header: string | undefined): boolean {
    const given = Buffer.from(header?.replace(/^Bearer\s+/i, '') ?? '');
    const expected = Buffer.from(this.key());
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
}
