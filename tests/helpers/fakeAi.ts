import { vi } from 'vitest';
import type { AiConnectionInfo, AiEvent, AiSnapshot, DeskCutApi } from '@shared/ipc';

/** A stand-in for window.deskcut.ai: records snapshots and lets the test send status and activity. */
export function fakeAi() {
  let listener: ((e: AiEvent) => void) | null = null;
  const snapshots: AiSnapshot[] = [];
  let info: AiConnectionInfo = {
    key: 'dk-AAAA-BBBB-CCCC-DDDD',
    setup: '{ "mcpServers": { "deskcut": {} } }',
    apps: [{ id: 'claude-desktop', name: 'Claude Desktop', found: true, added: false }],
  };
  const api: DeskCutApi['ai'] = {
    connection: vi.fn(async () => info),
    newKey: vi.fn(async () => (info = { ...info, key: 'dk-NEWK-EYNE-WKEY-NEWK' })),
    addToApp: vi.fn(async () => (info = { ...info, apps: info.apps.map((a) => ({ ...a, added: true })) })),
    publish: (s) => snapshots.push(s),
    status: vi.fn(async () => ({ status: 'waiting' as const, client: null })),
    onEvent: (l) => {
      listener = l;
      return () => (listener = null);
    },
  };
  return { api, snapshots, send: (e: AiEvent) => listener?.(e) };
}
