import { ipcMain } from 'electron';
import { CHAT_MODELS, isChatModel, isChatProvider, type ChatKeyInfo, type ChatTag } from '@shared/chat/chat';
import { IpcChannel } from '@shared/ipc';
import type { ChatKeyStore } from '../chat/ChatKeyStore';
import type { ChatService } from '../chat/ChatService';
import type { ChatClient } from '../chat/chatTypes';
import type { ChatProvider } from '@shared/chat/chat';

export interface ChatIpcDeps {
  keys: ChatKeyStore;
  chat: ChatService;
  clients: Record<ChatProvider, ChatClient>;
}

const MAX_TEXT = 20_000;
const MAX_TAGS = 8;

/** The in-app chat for the UI: the key in Settings, and sending, stopping and resetting replies. */
export function registerChatIpc({ keys, chat, clients }: ChatIpcDeps): void {
  ipcMain.handle(IpcChannel.chatKeyInfo, (): ChatKeyInfo => keys.info());

  ipcMain.handle(
    IpcChannel.chatSetKey,
    async (_event, provider: unknown, key: unknown): Promise<ChatKeyInfo> => {
      if (!isChatProvider(provider) || typeof key !== 'string')
        throw new Error('Expected a provider and a key.');
      await clients[provider].check(key.trim());
      return keys.set(provider, key);
    },
  );

  ipcMain.handle(IpcChannel.chatClearKey, (): ChatKeyInfo => keys.clear());

  ipcMain.handle(IpcChannel.chatSend, (_event, raw: unknown) => {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const tags = (Array.isArray(r['tags']) ? r['tags'] : [])
      .filter(
        (t): t is ChatTag =>
          !!t &&
          typeof t === 'object' &&
          typeof (t as ChatTag).label === 'string' &&
          typeof (t as ChatTag).detail === 'string',
      )
      .slice(0, MAX_TAGS)
      .map((t) => ({ label: t.label.slice(0, 120), detail: t.detail.slice(0, 600) }));
    return chat.send({
      text: typeof r['text'] === 'string' ? r['text'].slice(0, MAX_TEXT) : '',
      tags,
      model: isChatModel(r['model']) ? r['model'] : CHAT_MODELS[1]!.id,
    });
  });

  ipcMain.handle(IpcChannel.chatStop, () => chat.stop());
  ipcMain.handle(IpcChannel.chatReset, () => chat.reset());
}
