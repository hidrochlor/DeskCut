import { AddText } from '@shared/commands/clipCommands';
import { CommandBundle } from '@shared/commands/Command';
import { AddRow } from '@shared/commands/rowCommands';
import type { DeskCutApi } from '@shared/ipc';
import { activeVersion } from '@shared/project/createProject';
import {
  DEFAULT_KIT,
  STYLE_LABELS,
  cleanOverrides,
  parseKit,
  saveToKit,
  styleOf,
  type BrandKit,
  type Style,
  type StyleKey,
  type StyleOverrides,
  type TextKind,
} from '@shared/style/brandKit';
import type { Store } from '../core/Store';
import type { Actions } from './actions';
import type { AppState } from './AppState';

export const KIT_PANEL_ID = 'kit';

/** Placeholder words of a new text clip; the Clip panel selects them so typing replaces them. */
export const SAMPLE_TEXT: Record<TextKind, string> = {
  title: 'Your title',
  caption: 'Your *caption* here',
  callout: 'Look here',
};

/**
 * The brand kit (global, in Settings) and this video's changes to it (saved with the project).
 * A video's style = the kit, with its own changes on top.
 */
export class StyleOps {
  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
    private readonly api: DeskCutApi | undefined,
  ) {}

  kit(state: Readonly<AppState> = this.store.get()): BrandKit {
    return state.settings?.brandKit ?? DEFAULT_KIT;
  }

  overrides(state: Readonly<AppState> = this.store.get()): StyleOverrides {
    return state.project.style ?? {};
  }

  style(state: Readonly<AppState> = this.store.get()): Style {
    return styleOf(this.kit(state), state.project.style);
  }

  /** Keys this video changed. */
  changed(state: Readonly<AppState> = this.store.get()): StyleKey[] {
    const own = this.overrides(state);
    return STYLE_LABELS.map(([key]) => key).filter((key) => own[key] !== undefined);
  }

  /** Changes one thing for this video only. Setting it back to the kit's value unlinks nothing. */
  set<K extends StyleKey>(key: K, value: Style[K]): void {
    const kit = this.kit();
    const next = cleanOverrides({ ...this.overrides(), [key]: value }, kit);
    this.actions.setStyle(next);
  }

  /** Back to the brand kit: one thing, several, or everything. */
  reset(keys?: readonly StyleKey[]): void {
    if (!keys) {
      this.actions.setStyle({});
      return;
    }
    const next = { ...this.overrides() };
    for (const key of keys) delete next[key];
    this.actions.setStyle(next);
  }

  /** Copies this video's changes (or some of them) into the brand kit; they're linked again after. */
  async saveToKit(keys: readonly StyleKey[] = this.changed()): Promise<void> {
    const own = this.overrides();
    const picked: StyleOverrides = {};
    for (const key of keys) if (own[key] !== undefined) (picked as Record<string, unknown>)[key] = own[key];
    if (Object.keys(picked).length === 0) return;
    await this.saveKit(saveToKit(this.kit(), picked));
    this.reset(keys);
  }

  /** Replaces the brand kit (Settings, or the AI's draft). */
  async saveKit(kit: BrandKit): Promise<void> {
    const clean = parseKit(kit);
    const current = this.store.get().settings;
    if (this.api?.settings.setBrandKit) {
      this.actions.setSettings(await this.api.settings.setBrandKit(clean));
    } else if (current) {
      this.actions.setSettings({ ...current, brandKit: clean });
    } else {
      this.actions.setSettings({ schemaVersion: 1, watchFolder: null, brandKit: clean });
    }
  }

  /** Small kit edits from Settings. */
  async updateKit(patch: Partial<BrandKit>): Promise<void> {
    await this.saveKit({ ...this.kit(), ...patch });
  }

  /** The AI sent a draft: show it (screen "kit"). */
  receiveDraft(kit: BrandKit): void {
    this.actions.setKitDraft(kit);
    this.actions.openPanel(KIT_PANEL_ID);
    this.actions.addAiUnread();
  }

  async acceptDraft(): Promise<void> {
    const draft = this.store.get().ai.kitDraft;
    if (!draft) return;
    await this.saveKit(draft);
    this.actions.setKitDraft(null);
    this.actions.closePanel();
  }

  skipDraft(): void {
    this.actions.setKitDraft(null);
    this.actions.closePanel();
  }

  /**
   * Adds a text clip at the playhead on the first unlocked text row (making one if needed),
   * then selects it. With `edit` (the default) the Clip panel opens for typing; the Text panel
   * passes false so its list stays in view. Returns false when it couldn't.
   */
  addTextAtPlayhead(kind: TextKind = 'title', options: { edit?: boolean } = {}): boolean {
    const state = this.store.get();
    const version = activeVersion(state.project);
    const row = version.rows.find((r) => r.kind === 'text' && !r.locked);
    const add = row ? null : new AddRow('text');
    const text = new AddText(row?.id ?? add!.row.id, SAMPLE_TEXT[kind], kind, state.editor.playheadSec);
    if (!this.actions.execute(add ? new CommandBundle('Add text', [add, text]) : text)) return false;
    this.actions.selectClips([text.clipId], { openPanel: options.edit ?? true });
    return true;
  }
}
