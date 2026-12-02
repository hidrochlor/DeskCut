import { CommandBundle, type Command } from '@shared/commands/Command';
import { SetAspect } from '@shared/commands/rowCommands';
import type { DeskCutApi } from '@shared/ipc';
import { activeVersion } from '@shared/project/createProject';
import { keysFromTrack, type ActionTrack } from '@shared/versions/action';
import {
  SetFocus,
  SetVerticalLayout,
  SetVerticalOptions,
  layoutRows,
  makeVersion,
  nextVersionName,
  rebuildFrom,
  type Range,
} from '@shared/versions/versions';
import type { AspectRatio, Version, VerticalLayout } from '@shared/types/project';
import type { Store } from '../core/Store';
import type { Actions } from './actions';
import type { AppState } from './AppState';

export const VERSION_PANEL_ID = 'version';

/**
 * Versions of one project (P7): the Full cut, a 9:16 Short made from it, copies. Each keeps
 * its own edits; a version made from another can bring in that one's newer changes.
 */
export class VersionOps {
  private readonly tracks = new Map<string, ActionTrack>();

  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
    private readonly api: DeskCutApi | undefined,
  ) {}

  /** The version a version was made from, if it still exists. */
  sourceOf(version: Version, state: Readonly<AppState> = this.store.get()): Version | null {
    const id = version.source?.versionId;
    return id ? (state.project.versions.find((v) => v.id === id) ?? null) : null;
  }

  /** A new vertical version from the one on screen (or from `ranges` of it), shown at once. */
  newShort(ranges?: readonly Range[], name?: string): Version {
    const state = this.store.get();
    const from = activeVersion(state.project);
    const v = makeVersion(from, {
      name: name ?? nextVersionName(state.project.versions, 'Short'),
      aspect: '9:16',
      ...(ranges?.length ? { ranges } : {}),
    });
    this.actions.addVersion(v, 'New Short');
    this.actions.openPanel(VERSION_PANEL_ID);
    return v;
  }

  /** A copy of the version on screen, same shape. */
  duplicate(): void {
    const state = this.store.get();
    const from = activeVersion(state.project);
    const v = makeVersion(from, {
      name: nextVersionName(state.project.versions, `${from.name} copy`),
      aspect: from.aspect,
      ...(from.vertical ? { layout: from.vertical.layout } : {}),
    });
    this.actions.addVersion(v, 'Copy version');
    this.actions.openPanel(VERSION_PANEL_ID);
  }

  rename(id: string, name: string): void {
    const clean = name.trim().slice(0, 60);
    const { project } = this.store.get();
    if (!clean || project.versions.find((v) => v.id === id)?.name === clean) return;
    this.actions.setVersions(
      project.versions.map((v) => (v.id === id ? { ...v, name: clean } : v)),
      project.activeVersionId,
      'Rename version',
    );
  }

  /** Deletes a version (undoable). The last one can't go. */
  remove(id: string): void {
    const { project } = this.store.get();
    if (project.versions.length < 2) {
      this.actions.notify('A project keeps at least one version.');
      return;
    }
    const rest = project.versions.filter((v) => v.id !== id);
    const active = project.activeVersionId === id ? rest[0]!.id : project.activeVersionId;
    this.actions.setVersions(rest, active, 'Delete version');
    if (project.activeVersionId === id) this.actions.closePanel();
  }

  /**
   * The shape buttons: 9:16 opens the Short made from this version (or makes one); 16:9 / 1:1
   * on a Short go back to where it came from. A version with no pictures just changes shape.
   */
  goToShape(aspect: AspectRatio): void {
    const state = this.store.get();
    const current = activeVersion(state.project);
    if (current.aspect === aspect) return;
    const hasPictures = current.rows.some((r) => r.kind === 'video' && r.clips.length > 0);
    if (aspect === '9:16' && hasPictures) {
      const existing = state.project.versions.find(
        (v) => v.aspect === '9:16' && v.source?.versionId === current.id,
      );
      if (existing) {
        this.actions.setActiveVersion(existing.id);
        this.actions.openPanel(VERSION_PANEL_ID);
      } else this.newShort();
      return;
    }
    const source = this.sourceOf(current, state);
    if (current.aspect === '9:16' && source && source.aspect === aspect) {
      this.actions.setActiveVersion(source.id);
      if (state.ui.openPanel === VERSION_PANEL_ID) this.actions.closePanel();
      return;
    }
    this.actions.execute(new SetAspect(aspect));
  }

  setLayout(layout: VerticalLayout): void {
    this.actions.execute(new SetVerticalLayout(layout));
  }

  setZones(show: boolean): void {
    this.actions.execute(new SetVerticalOptions({ showZones: show }));
  }

  /**
   * Follow the action: works out where things happen in the main picture (once per file,
   * on this PC) and lets its crop move there. Off puts the crop back where it was.
   */
  async setFollow(on: boolean): Promise<void> {
    const state = this.store.get();
    const version = activeVersion(state.project);
    const { main } = layoutRows(version);
    const clips = (main?.clips ?? []).filter((c) => c.mediaId && c.transform?.band);
    if (!on) {
      const commands: Command[] = [new SetVerticalOptions({ follow: false })];
      for (const c of clips) if (c.transform?.focus) commands.push(new SetFocus(c.id, { keys: null }));
      this.actions.execute(new CommandBundle('Stop following the action', commands));
      return;
    }
    if (!this.api?.media.actionTrack) {
      this.actions.notify('Following the action works in the DeskCut app.');
      return;
    }
    if (clips.length === 0) {
      this.actions.notify('Nothing to follow: put a video in the main picture row first.');
      return;
    }
    this.actions.setVersionBusy('Finding the action…');
    try {
      const byId = new Map(state.project.media.map((m) => [m.id, m]));
      for (const c of clips) {
        const item = byId.get(c.mediaId!);
        if (!item?.fingerprint || item.kind !== 'video' || this.tracks.has(item.fingerprint)) continue;
        this.tracks.set(
          item.fingerprint,
          await this.api.media.actionTrack({
            path: item.path,
            fingerprint: item.fingerprint,
            ...(item.proxyPath ? { proxyPath: item.proxyPath } : {}),
          }),
        );
      }
      // The version may have changed while we waited: use it as it is now.
      const now = activeVersion(this.store.get().project);
      const nowMain = layoutRows(now).main;
      const commands: Command[] = [new SetVerticalOptions({ follow: true })];
      for (const c of nowMain?.clips ?? []) {
        const track = c.mediaId ? this.tracks.get(byId.get(c.mediaId)?.fingerprint ?? '') : undefined;
        if (!track || !c.transform?.band) continue;
        commands.push(new SetFocus(c.id, { keys: keysFromTrack(track, c.inSec, c.outSec) }));
      }
      this.actions.execute(new CommandBundle('Follow the action', commands));
    } catch (error) {
      this.actions.notify(
        `Couldn't find the action: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.actions.setVersionBusy(null);
    }
  }

  /** Remakes this version from its source as it is now (one undo step). */
  bringInChanges(): void {
    const state = this.store.get();
    const version = activeVersion(state.project);
    const source = this.sourceOf(version, state);
    if (!source) {
      this.actions.notify('The version this one was made from no longer exists.');
      return;
    }
    try {
      const fresh = rebuildFrom(version, source);
      this.actions.setVersions(
        state.project.versions.map((v) => (v.id === version.id ? fresh : v)),
        version.id,
        `Bring in changes from ${source.name}`,
      );
      this.actions.notify(`Up to date with ${source.name}. Undo brings back the old edit.`);
    } catch (error) {
      this.actions.notify(error instanceof Error ? error.message : String(error));
    }
  }
}
