/**
 * The in-app chat (P10 step 3): the creator talks to an AI model with their own API key.
 * The main process holds the key and the conversation and runs the same tools as MCP;
 * the UI only sees what to show. Shared by both sides.
 */

/** Providers the chat can use. Only the first is built so far. */
export type ChatProvider = 'anthropic';

export const CHAT_PROVIDERS: ReadonlyArray<{
  id: ChatProvider;
  name: string;
  keyHint: string;
  keyPage: string;
}> = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    keyHint: 'sk-ant-…',
    keyPage: 'https://console.anthropic.com/settings/keys',
  },
];

export function isChatProvider(value: unknown): value is ChatProvider {
  return CHAT_PROVIDERS.some((p) => p.id === value);
}

/** Speed/quality choice shown in the chat; each provider maps it to one of its models. */
export type ChatModel = 'fast' | 'balanced' | 'best';

export const CHAT_MODELS: ReadonlyArray<{ id: ChatModel; label: string }> = [
  { id: 'fast', label: 'Fast' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'best', label: 'Best' },
];

export function isChatModel(value: unknown): value is ChatModel {
  return value === 'fast' || value === 'balanced' || value === 'best';
}

/** What the UI may know about the saved key: never the key itself. */
export interface ChatKeyInfo {
  provider: ChatProvider | null;
  /** A key is saved on this PC. */
  saved: boolean;
  /** Last four characters, so the creator can tell which key it is. */
  ending: string | null;
  /** Keys can be kept encrypted on this PC (false = saving is refused). */
  canSave: boolean;
}

/** A clip or a moment the creator attached to a message with the + button. */
export interface ChatTag {
  /** What the chip shows, e.g. "Recording_1 · 1:05–1:20". */
  label: string;
  /** What the AI reads: ids and times it can use with the tools. */
  detail: string;
}

export interface ChatSendRequest {
  text: string;
  tags: ChatTag[];
  model: ChatModel;
}

/** Name the chat passes as the "client" of proposals, so Review can say where they came from. */
export const CHAT_CLIENT = 'DeskCut chat';

/** What the main process tells the UI while a reply comes in. `turn` ties the events to one reply. */
export type ChatEvent =
  | { kind: 'text'; turn: string; text: string }
  /** One thing the AI did (read the timeline, looked at frames…). */
  | { kind: 'step'; turn: string; text: string }
  /** The AI sent edits for Review. */
  | { kind: 'proposal'; turn: string; proposalId: string }
  /** The reply finished. `cost` is this reply's estimated price in US dollars. */
  | { kind: 'done'; turn: string; cost: number; ms: number }
  | { kind: 'error'; turn: string; message: string; cost: number }
  | { kind: 'stopped'; turn: string; cost: number };

/* Prices (US dollars per million tokens), checked December 2026 on the provider's pricing page. */

export interface ModelPrice {
  input: number;
  output: number;
  /** Reading a part of the prompt the provider kept from the last call. */
  cacheRead: number;
  /** Prompts longer than this (input tokens) are billed at the `long` prices. */
  longAbove?: number;
  long?: { input: number; output: number; cacheRead: number };
}

export interface ProviderModel {
  id: string;
  price: ModelPrice;
}

export const PROVIDER_MODELS: Record<ChatProvider, Record<ChatModel, ProviderModel>> = {
  anthropic: {
    fast: {
      id: 'claude-haiku-5-5',
      price: {
        input: 0.1,
        output: 0.5,
        cacheRead: 0.01,
        longAbove: 100_000,
        long: { input: 0.5, output: 2.5, cacheRead: 0.05 },
      },
    },
    balanced: { id: 'claude-sonnet-5-5', price: { input: 2, output: 10, cacheRead: 0.1 } },
    best: { id: 'claude-opus-5-5', price: { input: 4, output: 20, cacheRead: 0.2 } },
  },
};

/** Tokens one call used, as the provider reports them. */
export interface ChatUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Writing to the provider's prompt cache costs this much more than plain input. */
const CACHE_WRITE_FACTOR = 1.25;

/** Estimated price of one call in US dollars. */
export function costOf(price: ModelPrice, usage: ChatUsage): number {
  const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
  const p = price.long && price.longAbove !== undefined && prompt > price.longAbove ? price.long : price;
  const dollars =
    usage.input * p.input +
    usage.cacheWrite * p.input * CACHE_WRITE_FACTOR +
    usage.cacheRead * p.cacheRead +
    usage.output * p.output;
  return dollars / 1_000_000;
}

/** "≈ $0.04", "< $0.01" */
export function formatCost(dollars: number): string {
  if (dollars <= 0) return '$0.00';
  if (dollars < 0.01) return '< $0.01';
  return `≈ $${dollars.toFixed(2)}`;
}

/** The message the AI receives: the creator's words, then what they tagged. */
export function messageText(text: string, tags: readonly ChatTag[]): string {
  const body = text.trim();
  if (tags.length === 0) return body;
  return [body, '', 'Tagged in DeskCut:', ...tags.map((t) => `- ${t.label}: ${t.detail}`)].join('\n');
}

/** Added to DeskCut's MCP instructions for the chat. */
export const CHAT_INSTRUCTIONS =
  'You are talking to the creator inside DeskCut, in the AI panel next to their timeline. ' +
  'Reply in short, plain sentences; no headings, no tables, no long lists. ' +
  'The creator sees a line for every tool you use, so do not narrate tool calls. ' +
  'Tagged clips and moments come after "Tagged in DeskCut:" with their ids and times; use them with the tools. ' +
  'Changes always go to Review: after propose_edits or propose_short, say in one sentence what you sent and that it is waiting for review. ' +
  'Use read_resource for deskcut://recipes and deskcut://capabilities. Never mention the name of the AI model or company behind you.';
