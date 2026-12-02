import { vi } from 'vitest';
import type { DeskCutApi, ExportEvent, ExportRequest } from '@shared/ipc';

/** A stand-in for window.deskcut.export: records requests and lets the test send events. */
export function fakeExport(hardware: string | null = null) {
  let listener: ((e: ExportEvent) => void) | null = null;
  const requests: ExportRequest[] = [];
  let finish: (() => void) | null = null;
  const api: DeskCutApi['export'] = {
    capabilities: vi.fn(async () => ({ hardware })),
    start: vi.fn(
      (request: ExportRequest) =>
        new Promise<{ output: string }>((resolve) => {
          requests.push(request);
          finish = () => resolve({ output: request.output });
        }),
    ),
    cancel: vi.fn(async () => listener?.({ type: 'cancelled' })),
    onEvent: (l) => {
      listener = l;
      return () => (listener = null);
    },
    defaultOutput: vi.fn(async (folder: string, name: string) => `${folder}\\${name}.mp4`),
    pickOutput: vi.fn(async () => 'D:\\Out\\final.mp4'),
    reveal: vi.fn(async () => undefined),
  };
  return {
    api,
    requests,
    send: (e: ExportEvent) => listener?.(e),
    finish: () => finish?.(),
  };
}
