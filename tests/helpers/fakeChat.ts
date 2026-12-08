import { vi } from 'vitest';
import type { ChatKeyInfo, ChatSendRequest } from '@shared/chat/chat';
import type { DeskCutApi } from '@shared/ipc';

/** A stand-in for window.deskcut.chat: records what was sent; replies come as AI events from the test. */
export function fakeChat(saved = true) {
  let key: ChatKeyInfo = {
    provider: saved ? 'anthropic' : null,
    saved,
    ending: saved ? 'WXYZ' : null,
    canSave: true,
  };
  const sent: ChatSendRequest[] = [];
  const api: NonNullable<DeskCutApi['chat']> = {
    keyInfo: vi.fn(async () => key),
    setKey: vi.fn(async (provider, value: string) => {
      if (value === 'bad')
        throw new Error("Error invoking remote method 'chat:set-key': Error: The key was refused.");
      return (key = { provider, saved: true, ending: value.slice(-4), canSave: true });
    }),
    clearKey: vi.fn(async () => (key = { provider: null, saved: false, ending: null, canSave: true })),
    send: vi.fn(async (request: ChatSendRequest) => {
      sent.push(request);
      return { turn: 't1' };
    }),
    stop: vi.fn(async () => undefined),
    reset: vi.fn(async () => undefined),
  };
  return { api, sent };
}
