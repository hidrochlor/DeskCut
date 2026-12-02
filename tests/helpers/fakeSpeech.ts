import { vi } from 'vitest';
import type { DeskCutApi, EngineStatus, SpeechEvent } from '@shared/ipc';
import type { SpeechModel, Transcript } from '@shared/speech/transcript';

/** A stand-in for the main process's speech-to-text: no download, words given by the test. */
export function fakeSpeech(words: Record<string, Transcript['words']> = {}) {
  const listeners = new Set<(e: SpeechEvent) => void>();
  const state: EngineStatus = { engine: 'missing', models: { base: false, small: false } };
  const send = (e: SpeechEvent): void => listeners.forEach((l) => l(e));
  const api: DeskCutApi['speech'] = {
    status: vi.fn(async () => ({ ...state, models: { ...state.models } })),
    install: vi.fn(async (model: SpeechModel) => {
      send({ type: 'install', progress: { stage: 'engine', received: 5_000_000, total: 14_000_000 } });
      send({ type: 'install', progress: { stage: 'model', received: 70_000_000, total: 142_000_000 } });
      state.engine = 'ready';
      state.models[model] = true;
      send({ type: 'status', status: { ...state, models: { ...state.models } } });
      return { ...state, models: { ...state.models } };
    }),
    cancelInstall: vi.fn(async () => undefined),
    transcribe: vi.fn(async (source, model: SpeechModel, language: string): Promise<Transcript> => {
      send({ type: 'progress', fingerprint: source.fingerprint, percent: 50 });
      send({ type: 'done', fingerprint: source.fingerprint });
      return {
        schemaVersion: 1,
        language: language === 'auto' ? 'en' : language,
        model,
        words: words[source.fingerprint] ?? [],
      };
    }),
    cached: vi.fn(async () => null),
    cancel: vi.fn(async () => undefined),
    onEvent: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return { api, state, send };
}
