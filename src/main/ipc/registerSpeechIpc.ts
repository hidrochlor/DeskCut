import { BrowserWindow, ipcMain } from 'electron';
import { IpcChannel, type AppSettings, type EngineStatus, type SpeechEvent } from '@shared/ipc';
import type { SpeechModel, Transcript } from '@shared/speech/transcript';
import type { SettingsStore } from '../settings/SettingsStore';
import { parseExportDefaults, parseSpeech } from '../settings/SettingsStore';
import type { SpeechService } from '../speech/SpeechService';

/** Sends a speech event to every open window. */
export function broadcastSpeechEvent(event: SpeechEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IpcChannel.speechEvent, event);
  }
}

function model(value: unknown): SpeechModel {
  if (value !== 'base' && value !== 'small') throw new Error('Unknown speech model.');
  return value;
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.length > 4096) throw new Error(`Expected ${what}.`);
  return value;
}

export function registerSpeechIpc(speech: SpeechService, settings: SettingsStore): void {
  ipcMain.handle(IpcChannel.settingsSetSpeech, (_event, raw: unknown): AppSettings =>
    settings.update({ speech: parseSpeech(raw) }),
  );
  ipcMain.handle(IpcChannel.settingsSetExportDefaults, (_event, raw: unknown): AppSettings =>
    settings.update({ exportDefaults: parseExportDefaults(raw) }),
  );
  ipcMain.handle(IpcChannel.speechStatus, (): EngineStatus => speech.status());
  ipcMain.handle(IpcChannel.speechInstall, (_event, m: unknown): Promise<EngineStatus> =>
    speech.install(model(m)),
  );
  ipcMain.handle(IpcChannel.speechCancelInstall, (): void => speech.cancelInstall());
  ipcMain.handle(
    IpcChannel.speechTranscribe,
    (_event, source: unknown, m: unknown, language: unknown): Promise<Transcript> => {
      const s = (source && typeof source === 'object' ? source : {}) as Record<string, unknown>;
      return speech.transcribe(
        { path: text(s['path'], 'a file path'), fingerprint: text(s['fingerprint'], 'a file id') },
        model(m),
        text(language, 'a language'),
      );
    },
  );
  ipcMain.handle(
    IpcChannel.speechCached,
    (_event, fingerprint: unknown, m: unknown, language: unknown): Transcript | null =>
      speech.cached(text(fingerprint, 'a file id'), model(m), text(language, 'a language')),
  );
  ipcMain.handle(IpcChannel.speechCancel, (_event, fingerprint: unknown): void =>
    speech.cancel(text(fingerprint, 'a file id')),
  );
}
