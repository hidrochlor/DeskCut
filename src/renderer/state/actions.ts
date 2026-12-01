import type { AppInfo } from '@shared/ipc';
import type { AspectRatio } from '@shared/types/project';
import type { Store } from '../core/Store';
import type { AiStatus, AppState, PanelAnchor, PanelId } from './AppState';

/** The AI panel's id; opening it marks AI activity as seen. */
export const AI_PANEL_ID = 'ai';

/**
 * Every way the UI state can change. Components call these; nothing else calls store.update.
 * Each action name ("area/what") appears in the dev log.
 */
export class Actions {
  constructor(private readonly store: Store<AppState>) {}

  openPanel(id: PanelId, anchor: PanelAnchor | null = null): void {
    this.store.update('panel/open', (s) => ({
      ...s,
      ui: { ...s.ui, openPanel: id, anchor },
      ai: id === AI_PANEL_ID ? { ...s.ai, unread: 0 } : s.ai,
    }));
  }

  closePanel(): void {
    if (this.store.get().ui.openPanel === null) return;
    this.store.update('panel/close', (s) => ({ ...s, ui: { ...s.ui, openPanel: null, anchor: null } }));
  }

  togglePanel(id: PanelId, anchor: PanelAnchor | null = null): void {
    if (this.store.get().ui.openPanel === id) this.closePanel();
    else this.openPanel(id, anchor);
  }

  /** Changes the shape of the active version (16:9, 9:16, 1:1). */
  setAspect(aspect: AspectRatio): void {
    this.store.update('version/set-aspect', (s) => {
      const { project } = s;
      return {
        ...s,
        project: {
          ...project,
          versions: project.versions.map((v) => (v.id === project.activeVersionId ? { ...v, aspect } : v)),
        },
      };
    });
  }

  setActiveVersion(versionId: string): void {
    this.store.update('version/select', (s) => ({
      ...s,
      project: { ...s.project, activeVersionId: versionId },
    }));
  }

  setAiStatus(status: AiStatus, clientName: string | null = null): void {
    this.store.update('ai/status', (s) => ({ ...s, ai: { ...s.ai, status, clientName } }));
  }

  addAiUnread(count = 1): void {
    this.store.update('ai/unread', (s) => ({ ...s, ai: { ...s.ai, unread: s.ai.unread + count } }));
  }

  setAppInfo(info: AppInfo): void {
    this.store.update('app/info', (s) => ({ ...s, appInfo: info }));
  }
}
