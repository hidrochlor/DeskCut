import type { AiEvent, AiLinkStatus } from '@shared/ipc';

/** No word from the AI app for this long means it's gone (it says hello every 20 s). */
export const CONNECTED_FOR_MS = 50_000;

/**
 * Whether an AI app is connected right now, and a short log of what it did.
 * The MCP program says hello when it starts and every 20 s; any tool call counts too.
 */
export class AiLink {
  private lastSeen = 0;
  private client: string | null = null;
  private status: AiLinkStatus;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly emit: (event: AiEvent) => void,
    private readonly now: () => number = Date.now,
    serving = true,
  ) {
    this.status = serving ? 'waiting' : 'disconnected';
  }

  start(): void {
    this.timer = setInterval(() => this.refresh(), 5_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  current(): { status: AiLinkStatus; client: string | null } {
    this.refresh();
    return { status: this.status, client: this.client };
  }

  /** The bridge couldn't start (or stopped): nothing can connect. */
  setServing(serving: boolean): void {
    this.set(serving ? 'waiting' : 'disconnected');
  }

  seen(client?: string | null): void {
    this.lastSeen = this.now();
    const wasConnected = this.status === 'connected';
    if (client) this.client = client;
    this.set('connected');
    if (!wasConnected) this.log(`Connected${this.client ? ` · ${this.client}` : ''}`);
  }

  log(text: string): void {
    const d = new Date(this.now());
    const at = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    this.emit({ type: 'activity', at, text });
  }

  private refresh(): void {
    if (this.status === 'connected' && this.now() - this.lastSeen > CONNECTED_FOR_MS) this.set('waiting');
  }

  private set(status: AiLinkStatus): void {
    if (status === this.status) return;
    this.status = status;
    this.emit({ type: 'status', status, client: this.client });
  }
}
