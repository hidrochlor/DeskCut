import { applyChanges, ApplyChanges, checkChanges } from '@shared/ai/edits';
import { ApplyRecipe } from '@shared/commands/recipeCommands';
import { createId } from '@shared/id';
import { DEFAULT_AI_PERMISSIONS, type Version } from '@shared/types/project';
import type { Proposal, ProposedChange } from '@shared/types/proposals';
import type { Store } from '../core/Store';
import { AI_PANEL_ID, REVIEW_PANEL_ID, type Actions } from './actions';
import { VERSION_PANEL_ID } from './VersionOps';
import { makeVersion } from '@shared/versions/versions';
import { isPanelShown, type AppState } from './AppState';

/**
 * Reviewing what the AI proposed (screen 6): pick changes, preview them, apply them as one
 * undoable step or as a new version, or discard. The project only changes on Apply.
 */
export class ReviewOps {
  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
  ) {}

  /** A proposal arrived (or was updated) from the AI. */
  receive(proposal: Proposal): void {
    this.actions.upsertProposal(proposal);
    if (proposal.changes.length === 0) return;
    const state = this.store.get();
    if ({ ...DEFAULT_AI_PERMISSIONS, ...state.project.ai }.autoApply && proposal.status === 'pending') {
      this.open(proposal.id, false);
      this.apply();
      return;
    }
    // Show it right away unless the user is busy in another panel; the ✦ dot tells them otherwise.
    const open = state.ui.openPanel;
    if (open === null || open === AI_PANEL_ID || open === REVIEW_PANEL_ID) this.open(proposal.id);
  }

  proposal(state: Readonly<AppState> = this.store.get()): Proposal | null {
    const id = state.review.proposalId;
    return (state.project.proposals ?? []).find((p) => p.id === id) ?? null;
  }

  /** The newest proposal still waiting for the user. */
  pending(state: Readonly<AppState> = this.store.get()): Proposal | null {
    return [...(state.project.proposals ?? [])].reverse().find((p) => p.status === 'pending') ?? null;
  }

  open(id: string, showPanel = true): void {
    const p = (this.store.get().project.proposals ?? []).find((x) => x.id === id);
    if (!p) return;
    this.stopPreview();
    this.actions.setReview({ proposalId: id, selected: p.changes.map((c) => c.id) });
    // Review shows inside the AI panel, in place of Chat / Edits.
    if (showPanel && !isPanelShown(this.store.get().ui, AI_PANEL_ID)) this.actions.openPanel(AI_PANEL_ID);
  }

  /** Back from Review: the proposal keeps waiting, the AI panel shows Chat / Edits again. */
  close(): void {
    this.stopPreview();
    this.actions.setReview({ proposalId: null, selected: [] });
  }

  toggle(changeId: string): void {
    const { selected } = this.store.get().review;
    const next = selected.includes(changeId)
      ? selected.filter((id) => id !== changeId)
      : [...selected, changeId];
    const previewing = this.store.get().review.original !== null;
    this.actions.setReview({ selected: next });
    if (previewing) this.refreshPreview();
  }

  /** The version the proposal is for, as it is now (before any preview swap). */
  baseVersion(state: Readonly<AppState> = this.store.get()): Version | null {
    const p = this.proposal(state);
    if (!p) return null;
    return state.review.original ?? state.project.versions.find((v) => v.id === p.versionId) ?? null;
  }

  selectedChanges(state: Readonly<AppState> = this.store.get()): ProposedChange[] {
    const p = this.proposal(state);
    return p ? p.changes.filter((c) => state.review.selected.includes(c.id)) : [];
  }

  /** Changes that no longer fit the timeline (the user edited it since), with the reason. */
  stale(state: Readonly<AppState> = this.store.get()): Map<string, string> {
    const p = this.proposal(state);
    const base = this.baseVersion(state);
    const out = new Map<string, string>();
    if (!p || !base) return out;
    const checked = checkChanges(state.project, base, p.changes);
    for (const r of checked.rejected) {
      const change = p.changes.find((c) => c.title === r.title);
      if (change) out.set(change.id, r.reason);
    }
    return out;
  }

  /** The version with the ticked changes applied, or the reason it can't be. */
  result(state: Readonly<AppState> = this.store.get()): { version: Version } | { error: string } {
    const base = this.baseVersion(state);
    if (!base) return { error: 'This version no longer exists.' };
    try {
      const p = this.proposal(state);
      if (p?.newVersion) {
        // Moments for a new version (e.g. a Short): made from the ticked ones.
        const ranges = this.selectedChanges(state)
          .flatMap((c) => c.ops)
          .flatMap((o) => (o.op === 'keep' ? [{ from: o.from, to: o.to }] : []));
        if (ranges.length === 0) return { error: 'Tick at least one moment.' };
        return {
          version: makeVersion(base, {
            name: uniqueName(state, p.newVersion.name),
            aspect: p.newVersion.aspect,
            ranges,
            ...(p.newVersion.layout ? { layout: p.newVersion.layout } : {}),
          }),
        };
      }
      return { version: applyChanges(state.project, base, this.selectedChanges(state)) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }

  startPreview(): void {
    const state = this.store.get();
    const base = this.baseVersion(state);
    const result = this.result(state);
    if (!base || 'error' in result) {
      this.actions.notify('error' in result ? result.error : 'Nothing to preview.');
      return;
    }
    if (state.project.activeVersionId !== base.id) this.actions.setActiveVersion(base.id);
    // A new version previews in the place of the one it's made from.
    this.actions.swapVersion({ ...result.version, id: base.id }, base);
    this.actions.setPlayhead(0);
  }

  stopPreview(): void {
    const original = this.store.get().review.original;
    if (original) this.actions.swapVersion(original, null);
  }

  apply(asNewVersion = false): boolean {
    const p = this.proposal();
    if (!p) return false;
    this.stopPreview();
    const state = this.store.get();
    const changes = this.selectedChanges(state);
    const base = this.baseVersion(state);
    if (!base || changes.length === 0) {
      this.actions.notify('Tick at least one change to apply.');
      return false;
    }
    const label = `AI: ${p.summary}`;
    let ok: boolean;
    if (p.newVersion) {
      const result = this.result(state);
      if ('error' in result) {
        this.actions.notify(result.error);
        return false;
      }
      this.actions.addVersion(result.version, label, { source: 'ai', steps: changes.map((c) => c.title) });
      this.actions.openPanel(VERSION_PANEL_ID);
      this.actions.setProposalStatus(p.id, 'applied');
      this.actions.setReview({ proposalId: null, selected: [] });
      this.actions.settleBoardSteps('applied');
      this.actions.notify(`Made “${result.version.name}”. The ${base.name} is unchanged. Ctrl+Z undoes it.`);
      return true;
    }
    if (asNewVersion) {
      const result = this.result(state);
      if ('error' in result) {
        this.actions.notify(result.error);
        return false;
      }
      this.actions.addVersion(
        { ...result.version, id: createId('ver'), name: uniqueName(state, `${base.name} · AI`) },
        label,
        { source: 'ai', steps: changes.map((c) => c.title) },
      );
      ok = true;
    } else {
      if (state.project.activeVersionId !== base.id) this.actions.setActiveVersion(base.id);
      // A recipe from your AI (apply_recipe) marks the clips it makes or changes, like one applied here.
      const recipe = /^Recipe: (.+)$/.exec(p.request ?? '')?.[1];
      const edits = new ApplyChanges(label, state.project, changes);
      ok = this.actions.execute(recipe ? new ApplyRecipe(recipe, edits) : edits, {
        source: 'ai',
        steps: changes.map((c) => c.title),
      });
    }
    if (!ok) return false;
    this.actions.setProposalStatus(p.id, 'applied');
    this.actions.setReview({ proposalId: null, selected: [] });
    this.actions.settleBoardSteps('applied');
    this.actions.notify(
      `Applied ${changes.length} AI edit${changes.length === 1 ? '' : 's'}${asNewVersion ? ' as a new version' : ''}. Ctrl+Z undoes it.`,
    );
    return true;
  }

  discard(): void {
    const p = this.proposal();
    if (!p) return;
    this.stopPreview();
    this.actions.setProposalStatus(p.id, 'discarded');
    this.actions.setReview({ proposalId: null, selected: [] });
    this.actions.settleBoardSteps('discarded');
  }

  private refreshPreview(): void {
    const original = this.store.get().review.original;
    if (!original) return;
    this.actions.swapVersion(original, null);
    this.startPreview();
  }
}

function uniqueName(state: Readonly<AppState>, base: string): string {
  const names = new Set(state.project.versions.map((v) => v.name));
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!names.has(name)) return name;
  }
}
