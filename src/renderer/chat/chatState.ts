import type { ChatEvent, ChatKeyInfo, ChatModel, ChatTag } from '@shared/chat/chat';
import { formatTime } from '@shared/project/resolution';
import { clipEnd } from '@shared/timeline/timeline';
import type { Project, Version } from '@shared/types/project';

/** One message in the chat as the UI shows it. */
export interface ChatMessage {
  id: string;
  role: 'you' | 'ai';
  text: string;
  tags?: ChatTag[];
  /** What the AI did while answering (one line per tool). */
  steps: string[];
  /** Edits it sent for Review. */
  proposals: string[];
  state: 'working' | 'done' | 'error' | 'stopped';
  error?: string;
  /** How long the reply took. */
  ms?: number;
}

export interface ChatState {
  /** null = not asked yet (or no app API). */
  key: ChatKeyInfo | null;
  model: ChatModel;
  messages: ChatMessage[];
  /** Chips waiting in the message box. */
  tags: ChatTag[];
  busy: boolean;
  /** Estimated price of this chat so far, in US dollars. */
  cost: number;
}

export function emptyChat(model: ChatModel = 'balanced'): ChatState {
  return { key: null, model, messages: [], tags: [], busy: false, cost: 0 };
}

/** Id of the reply that's on its way, until the first event names it. */
export const PENDING = 'pending';

/** The creator sent a message: show it, and an empty reply that fills in as events arrive. */
export function chatSent(chat: ChatState, text: string, id: string): ChatState {
  return {
    ...chat,
    busy: true,
    tags: [],
    messages: [
      ...chat.messages,
      {
        id,
        role: 'you',
        text,
        ...(chat.tags.length ? { tags: chat.tags } : {}),
        steps: [],
        proposals: [],
        state: 'done',
      },
      { id: PENDING, role: 'ai', text: '', steps: [], proposals: [], state: 'working' },
    ],
  };
}

export function applyChatEvent(chat: ChatState, event: ChatEvent): ChatState {
  let index = chat.messages.findIndex((m) => m.id === event.turn);
  if (index < 0) index = chat.messages.findIndex((m) => m.id === PENDING);
  if (index < 0) return chat;
  const old = chat.messages[index]!;
  let m: ChatMessage = { ...old, id: event.turn };
  let { busy, cost } = chat;
  switch (event.kind) {
    case 'text':
      m = { ...m, text: m.text + event.text };
      break;
    case 'step':
      m = { ...m, steps: [...m.steps, event.text] };
      break;
    case 'proposal':
      m = m.proposals.includes(event.proposalId)
        ? m
        : { ...m, proposals: [...m.proposals, event.proposalId] };
      break;
    case 'done':
      m = { ...m, state: 'done', ms: event.ms };
      busy = false;
      cost += event.cost;
      break;
    case 'error':
      m = { ...m, state: 'error', error: event.message };
      busy = false;
      cost += event.cost;
      break;
    case 'stopped':
      m = { ...m, state: 'stopped' };
      busy = false;
      cost += event.cost;
      break;
  }
  const messages = [...chat.messages];
  messages[index] = m;
  return { ...chat, messages, busy, cost };
}

/** Sending failed before any reply started (no key, no network…). */
export function chatFailed(chat: ChatState, message: string): ChatState {
  const index = chat.messages.findIndex((m) => m.id === PENDING);
  if (index < 0) return { ...chat, busy: false };
  const messages = [...chat.messages];
  messages[index] = { ...messages[index]!, id: `failed-${index}`, state: 'error', error: message };
  return { ...chat, busy: false, messages };
}

/**
 * Chips for the + button: one per selected clip (with its row, times and file, so the AI can
 * use them in edits), or the playhead when nothing is selected.
 */
export function tagsFor(
  project: Project,
  version: Version,
  clipIds: readonly string[],
  playhead: number,
): ChatTag[] {
  const tags: ChatTag[] = [];
  for (const row of version.rows) {
    for (const clip of row.clips) {
      if (!clipIds.includes(clip.id)) continue;
      const media = clip.mediaId ? project.media.find((m) => m.id === clip.mediaId) : undefined;
      const file = media ? (media.name ?? media.path.split(/[\\/]/).pop() ?? 'clip') : '';
      const name = media
        ? file.replace(/\.[^.]+$/, '')
        : clip.text
          ? `“${clip.text.slice(0, 24)}”`
          : row.name;
      const from = clip.startSec;
      const to = clipEnd(clip);
      tags.push({
        label: `${name} · ${formatTime(from)}–${formatTime(to)}`,
        detail:
          `clip "${clip.id}" on row "${row.name}" (row id "${row.id}"), ${round(from)}–${round(to)} s on the timeline` +
          (media ? `, from file "${file}" (${round(clip.inSec)}–${round(clip.outSec)} s of the file)` : '') +
          (clip.text ? `, text "${clip.text}"` : ''),
      });
    }
  }
  if (tags.length > 0) return tags;
  return [
    {
      label: `Playhead · ${formatTime(playhead)}`,
      detail: `the moment at ${round(playhead)} s on the timeline`,
    },
  ];
}

function round(sec: number): number {
  return Math.round(sec * 100) / 100;
}
