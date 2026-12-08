import type { ChatEvent, ChatModel, ChatProvider } from '@shared/chat/chat';
import type { DeskCutApi } from '@shared/ipc';
import { activeVersion } from '@shared/project/createProject';
import { createId } from '@shared/id';
import type { Store } from '../core/Store';
import { tagsFor } from '../chat/chatState';
import type { Actions } from './actions';
import type { AppState } from './AppState';

/**
 * The in-app chat (P10) on the UI side: sends messages to the main process, which talks to
 * the provider and runs the tools; replies come back as events. A new chat starts whenever
 * another project opens, so one project's conversation never leaks into the next.
 */
export class ChatOps {
  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
    private readonly api?: DeskCutApi,
  ) {}

  get available(): boolean {
    return Boolean(this.api?.chat);
  }

  start(): () => void {
    void this.loadKey();
    return this.store.select(
      (s) => s.session.folder,
      () => this.newChat(),
    );
  }

  receive(event: ChatEvent): void {
    this.actions.chatEvent(event);
  }

  /** Sends what's in the box with its chips. Returns false when there's nothing to send. */
  send(text: string): boolean {
    const chat = this.store.get().chat;
    const api = this.api?.chat;
    if (!api || chat.busy || (!text.trim() && chat.tags.length === 0)) return false;
    const tags = chat.tags;
    this.actions.chatSent(text.trim(), createId('msg'));
    api
      .send({ text: text.trim() || 'Look at what I tagged.', tags, model: chat.model })
      .catch((error: unknown) => {
        this.actions.chatFailed(reason(error));
      });
    return true;
  }

  stop(): void {
    void this.api?.chat?.stop();
  }

  newChat(): void {
    void this.api?.chat?.reset();
    this.actions.resetChat();
  }

  setModel(model: ChatModel): void {
    this.actions.setChatModel(model);
  }

  /** The + button: the selected clips, or the playhead when nothing is selected. */
  tagSelection(): void {
    const s = this.store.get();
    this.actions.addChatTags(
      tagsFor(s.project, activeVersion(s.project), s.editor.selectedClipIds, s.editor.playheadSec),
    );
  }

  removeTag(index: number): void {
    this.actions.removeChatTag(index);
  }

  async loadKey(): Promise<void> {
    const api = this.api?.chat;
    if (!api) return;
    try {
      this.actions.setChatKey(await api.keyInfo());
    } catch {
      // Leave it unknown; Settings asks again when opened.
    }
  }

  /** Checks the key with the provider and keeps it. Resolves to null, or why it didn't work. */
  async saveKey(provider: ChatProvider, key: string): Promise<string | null> {
    const api = this.api?.chat;
    if (!api) return 'The chat only works in the DeskCut app.';
    try {
      this.actions.setChatKey(await api.setKey(provider, key));
      return null;
    } catch (error) {
      return reason(error);
    }
  }

  async clearKey(): Promise<void> {
    const api = this.api?.chat;
    if (!api) return;
    this.actions.setChatKey(await api.clearKey());
  }
}

/** Electron wraps errors from the main process: keep only the sentence for the creator. */
function reason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}
