import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isChatProvider, type ChatKeyInfo, type ChatProvider } from '@shared/chat/chat';

/** Encrypts with the operating system's own key store (Electron safeStorage in the app). */
export interface KeyCipher {
  available(): boolean;
  encrypt(text: string): Buffer;
  decrypt(data: Buffer): string;
}

/**
 * The creator's API key for the in-app chat. Kept in its own file in the app data folder,
 * encrypted by Windows (or macOS/Linux) for this user on this PC; never in a project, never
 * sent to the UI. Without encryption the key isn't saved at all.
 */
export class ChatKeyStore {
  constructor(
    private readonly file: string,
    private readonly cipher: KeyCipher,
  ) {}

  info(): ChatKeyInfo {
    const saved = this.get();
    return {
      provider: saved?.provider ?? null,
      saved: saved !== null,
      ending: saved ? saved.key.slice(-4) : null,
      canSave: this.cipher.available(),
    };
  }

  get(): { provider: ChatProvider; key: string } | null {
    if (!existsSync(this.file)) return null;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as { provider?: unknown; key?: unknown };
      if (!isChatProvider(raw.provider) || typeof raw.key !== 'string') return null;
      const key = this.cipher.decrypt(Buffer.from(raw.key, 'base64'));
      return key ? { provider: raw.provider, key } : null;
    } catch {
      // Copied from another PC or user: it can't be read here. Treat it as no key.
      return null;
    }
  }

  set(provider: ChatProvider, key: string): ChatKeyInfo {
    const clean = key.trim();
    if (!clean) throw new Error('Paste a key first.');
    if (!this.cipher.available())
      throw new Error("This PC can't keep the key encrypted, so DeskCut won't save it.");
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    writeFileSync(
      temp,
      JSON.stringify({ provider, key: this.cipher.encrypt(clean).toString('base64') }, null, 2),
    );
    renameSync(temp, this.file);
    return this.info();
  }

  clear(): ChatKeyInfo {
    rmSync(this.file, { force: true });
    return this.info();
  }
}
