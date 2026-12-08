import { readFileSync } from 'node:fs';

/** "Open DeskCut first" — shown to the model when the app isn't running. */
export const APP_CLOSED =
  'DeskCut is not open. Ask the user to open DeskCut and their project, then try again.';

const TIMEOUT_MS = 120_000;

/** Sends requests to the running DeskCut app, found through the bridge file it writes at start. */
export class BridgeClient {
  constructor(
    private readonly bridgeFile: string,
    private readonly key: string,
  ) {}

  async call(method: string, params: Record<string, unknown>): Promise<unknown> {
    let port: number;
    try {
      port = (JSON.parse(readFileSync(this.bridgeFile, 'utf8')) as { port: number }).port;
    } catch {
      throw new Error(APP_CLOSED);
    }
    let response: Response;
    try {
      response = await fetch(`http://127.0.0.1:${port}/rpc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.key}` },
        body: JSON.stringify({ method, params }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new Error(APP_CLOSED);
    }
    const body = (await response.json().catch(() => ({}))) as { result?: unknown; error?: string };
    if (response.status === 401) {
      throw new Error(
        'DeskCut refused the key. In DeskCut, open Settings → Connections → MCP and set up your AI app again.',
      );
    }
    if (!response.ok) throw new Error(body.error ?? `DeskCut answered ${response.status}.`);
    return body.result;
  }
}
