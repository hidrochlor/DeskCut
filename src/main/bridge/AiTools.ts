import { readFileSync } from 'node:fs';
import type { AiSnapshot } from '@shared/ipc';
import { describeCapabilities, describeProject, describeTimeline, findVersion } from '@shared/mcp/describe';
import { applyChanges, checkChanges, readChanges } from '@shared/ai/edits';
import { createId } from '@shared/id';
import { formatTime } from '@shared/project/resolution';
import { versionDuration } from '@shared/timeline/timeline';
import type { WaveformData } from '@shared/types/media';
import {
  DEFAULT_AI_PERMISSIONS,
  type AiPermissions,
  type MediaItem,
  type Project,
  type Version,
} from '@shared/types/project';
import type { Proposal, UnsupportedRequest } from '@shared/types/proposals';
import {
  DEFAULT_KIT,
  STYLE_LABELS,
  describeValue,
  parseKit,
  styleOf,
  type BrandKit,
} from '@shared/style/brandKit';
import type { AspectRatio } from '@shared/types/project';
import type { Clip } from '@shared/types/project';
import { timelineLevels, type Peaks } from './audioLevels';
import { frameTimes, renderFrame } from './frames';
import { findSceneChanges, sceneParts } from './sceneChanges';

export type ToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

export interface ToolResult {
  content: ToolContent[];
  isError?: boolean;
}

export interface AiToolsDeps {
  ffmpeg: string;
  tempDir: string;
  snapshot: () => AiSnapshot;
  /** One line for the activity list in the app. */
  log: (text: string) => void;
  /** Hands a new or updated proposal to the app for Review. */
  propose: (proposal: Proposal) => void;
  /** The brand kit saved in Settings. */
  brandKit?: () => BrandKit;
  /** Hands a drafted kit to the app; the user saves or skips it. */
  proposeKit?: (kit: BrandKit) => void;
  /** Path of the drawn picture of a text clip, when the app has drawn it. */
  textImage?: (clip: Clip, project: Project, aspect: AspectRatio) => string | null;
  now?: () => Date;
}

/** A reason the AI can read and pass on to the user. */
class ToolError extends Error {}

const PERMISSION_TEXT: Record<keyof AiPermissions, string> = {
  readTimeline: 'reading the timeline',
  soundLevels: 'listening to sound levels',
  frames: 'looking at still frames',
  autoApply: 'applying edits',
};

type Args = Record<string, unknown>;

/** Runs the MCP tools against the project open in the app. Read-only. */
export class AiTools {
  private readonly peaks = new Map<string, Peaks | null>();

  constructor(private readonly deps: AiToolsDeps) {}

  async call(name: string, args: Args = {}, client: string | null = null): Promise<ToolResult> {
    try {
      switch (name) {
        case 'get_project':
          return this.getProject();
        case 'get_timeline':
          return this.getTimeline(args);
        case 'get_audio_levels':
          return this.getAudioLevels(args);
        case 'get_scene_changes':
          return await this.getSceneChanges(args);
        case 'get_frames':
          return await this.getFrames(args);
        case 'propose_edits':
          return this.proposeEdits(args, client);
        case 'update_proposal':
          return this.updateProposal(args, client);
        case 'get_brand_kit':
          return this.getBrandKit();
        case 'propose_brand_kit':
          return this.proposeBrandKit(args);
        default:
          throw new ToolError(`DeskCut has no tool called "${name}".`);
      }
    } catch (error) {
      const text =
        error instanceof ToolError || error instanceof RangeError
          ? error.message
          : `Something went wrong in DeskCut: ${error instanceof Error ? error.message : String(error)}`;
      return { content: [{ type: 'text', text }], isError: true };
    }
  }

  read(uri: string): { uri: string; mimeType: string; text: string } {
    const json = (value: unknown): { uri: string; mimeType: string; text: string } => ({
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(value, null, 2),
    });
    switch (uri) {
      case 'deskcut://capabilities':
        return json(describeCapabilities());
      case 'deskcut://project': {
        const { project, missing } = this.open();
        this.deps.log('Read the project');
        return json(describeProject(project, missing));
      }
      case 'deskcut://timeline': {
        const { project } = this.open('readTimeline');
        this.deps.log('Read the timeline');
        return json(describeTimeline(project, findVersion(project)));
      }
      default:
        throw new ToolError(`Unknown resource ${uri}.`);
    }
  }

  private open(permission?: keyof AiPermissions): { project: Project; missing: string[] } {
    const { project, missing } = this.deps.snapshot();
    if (!project)
      throw new ToolError(
        'No project is open in DeskCut. Ask the user to open or create one, then try again.',
      );
    const allowed = { ...DEFAULT_AI_PERMISSIONS, ...project.ai };
    if (permission && !allowed[permission]) {
      throw new ToolError(
        `The user turned off ${PERMISSION_TEXT[permission]} for this project (DeskCut → plug icon → What it can do).`,
      );
    }
    return { project, missing };
  }

  private kit(): BrandKit {
    return this.deps.brandKit?.() ?? DEFAULT_KIT;
  }

  private getBrandKit(): ToolResult {
    const kit = this.kit();
    const { project } = this.deps.snapshot();
    const style = styleOf(kit, project?.style);
    const changes = project?.style
      ? STYLE_LABELS.filter(([key]) => project.style?.[key] !== undefined).map(([key, label]) => ({
          setting: label,
          brandKit: describeValue(key, kit[key]),
          thisVideo: describeValue(key, style[key]),
        }))
      : [];
    this.deps.log('Read the brand kit');
    return text({
      brandKit: Object.fromEntries(STYLE_LABELS.map(([key, label]) => [label, describeValue(key, kit[key])])),
      raw: { ...kit, rules: undefined, answers: undefined },
      editingRules: kit.rules.filter((r) => r.on).map((r) => r.text),
      ...(project ? { thisVideoChanges: changes } : {}),
      note: "Text clips you add are drawn with this video's style. Follow the editing rules.",
    });
  }

  private proposeBrandKit(args: Args): ToolResult {
    if (!this.deps.proposeKit) throw new ToolError('This version of DeskCut cannot take a brand kit draft.');
    const raw = args['kit'];
    if (!raw || typeof raw !== 'object') throw new ToolError('"kit" must be an object.');
    const draft = parseKit(
      { ...(raw as Record<string, unknown>), answers: args['answers'] ?? [] },
      this.kit(),
    );
    this.deps.proposeKit(draft);
    this.deps.log('Drafted a brand kit');
    return text({
      ok: true,
      shown: 'DeskCut is showing the draft to the user. They can save it, skip it, or ask you to change it.',
      draft: { ...draft, answers: undefined },
    });
  }

  private getProject(): ToolResult {
    const { project, missing } = this.open();
    this.deps.log('Read the project');
    return text(describeProject(project, missing));
  }

  private getTimeline(args: Args): ToolResult {
    const { project } = this.open('readTimeline');
    const version = findVersion(project, str(args['version']));
    this.deps.log(`Read the timeline (${version.name})`);
    return text(describeTimeline(project, version));
  }

  private getAudioLevels(args: Args): ToolResult {
    const { project } = this.open('soundLevels');
    const version = findVersion(project, str(args['version']));
    const result = timelineLevels(project, version, (item) => this.peaksFor(item), {
      ...opt('from', num(args['from'])),
      ...opt('to', num(args['to'])),
      ...opt('every', num(args['every'])),
    });
    this.deps.log(`Checked sound levels (${formatTime(result.from)}–${formatTime(result.to)})`);
    return text(result);
  }

  private async getSceneChanges(args: Args): Promise<ToolResult> {
    const { project } = this.open('frames');
    const version = findVersion(project, str(args['version']));
    const sensitivity = Math.min(0.9, Math.max(0.05, num(args['sensitivity']) ?? 0.35));
    const parts = sceneParts(project, version, num(args['from']) ?? 0, num(args['to']));
    const changes = await findSceneChanges(this.deps.ffmpeg, parts, sensitivity);
    this.deps.log(`Looked for scene changes (found ${changes.length})`);
    return text({
      sensitivity,
      changes,
      note: 'score: how different the picture is from the one before, 0..1.',
    });
  }

  private async getFrames(args: Args): Promise<ToolResult> {
    const { project } = this.open('frames');
    const version = findVersion(project, str(args['version']));
    const times = frameTimes(versionDuration(version), {
      ...opt(
        'times',
        Array.isArray(args['times'])
          ? args['times'].filter((t): t is number => typeof t === 'number')
          : undefined,
      ),
      ...opt('from', num(args['from'])),
      ...opt('to', num(args['to'])),
      ...opt('every', num(args['every'])),
    });
    if (times.length === 0) throw new ToolError('Nothing on the timeline to look at yet.');
    const content: ToolContent[] = [];
    for (const t of times) {
      const jpg = await renderFrame(
        this.deps.ffmpeg,
        project,
        version,
        t,
        this.deps.tempDir,
        undefined,
        (clip) => (this.deps.textImage ? this.deps.textImage(clip, project, version.aspect) : null),
      );
      content.push({
        type: 'text',
        text: `Frame at ${t.toFixed(2)} s (${formatTime(t)})${jpg ? '' : ': nothing on screen (black)'}`,
      });
      if (jpg) content.push({ type: 'image', data: jpg.toString('base64'), mimeType: 'image/jpeg' });
    }
    this.deps.log(`Looked at ${times.length} frame${times.length === 1 ? '' : 's'}`);
    return { content };
  }

  private proposeEdits(args: Args, client: string | null): ToolResult {
    const { project } = this.open();
    const version = findVersion(project, str(args['version']));
    const summary = str(args['summary'])?.slice(0, 160) ?? 'Suggested edits';
    const proposal = this.check(
      project,
      version,
      {
        id: createId('prop'),
        versionId: version.id,
        summary,
        ...opt('request', str(args['request'])?.slice(0, 500)),
        createdAt: (this.deps.now?.() ?? new Date()).toISOString(),
        ...opt('client', client ?? undefined),
        changes: [],
        unsupported: [],
        status: 'pending',
      },
      args['changes'],
    );
    return this.reply(project, version, proposal, 'Proposed');
  }

  private updateProposal(args: Args, client: string | null): ToolResult {
    const { project } = this.open();
    const id = str(args['id']);
    const existing = (project.proposals ?? []).find((p) => p.id === id);
    if (!existing) throw new ToolError(`No proposal "${id ?? ''}". Use propose_edits to make a new one.`);
    if (existing.status !== 'pending')
      throw new ToolError(`That proposal was already ${existing.status}. Make a new one with propose_edits.`);
    const version = project.versions.find((v) => v.id === existing.versionId) ?? findVersion(project);
    const proposal = this.check(
      project,
      version,
      {
        ...existing,
        ...opt('summary', str(args['summary'])?.slice(0, 160)),
        ...opt('client', client ?? existing.client),
        changes: [],
        unsupported: [],
      },
      args['changes'],
    );
    return this.reply(project, version, proposal, 'Updated');
  }

  /** Reads and checks the AI's changes into the proposal; remembers what couldn't be done. */
  private check(
    project: Project,
    version: Version,
    base: Proposal,
    raw: unknown,
  ): Proposal & { rejected: UnsupportedRequest[] } {
    const read = readChanges(raw);
    const checked = checkChanges(project, version, read.changes);
    return {
      ...base,
      changes: checked.accepted,
      unsupported: read.unsupported,
      rejected: [...read.invalid, ...checked.rejected],
    };
  }

  private reply(
    project: Project,
    version: Version,
    proposal: Proposal & { rejected: UnsupportedRequest[] },
    verb: string,
  ): ToolResult {
    const { rejected, ...stored } = proposal;
    const before = versionDuration(version);
    let after = before;
    try {
      after = versionDuration(applyChanges(project, version, stored.changes));
    } catch {
      // Changes that work one by one but clash together: the user sees them in Review anyway.
    }
    if (stored.changes.length > 0 || stored.unsupported.length > 0) this.deps.propose(stored);
    const auto = { ...DEFAULT_AI_PERMISSIONS, ...project.ai }.autoApply;
    const n = stored.changes.length;
    this.deps.log(
      `${verb} ${n} edit${n === 1 ? '' : 's'}${rejected.length ? ` (${rejected.length} rejected)` : ''}`,
    );
    return text({
      proposalId: stored.id,
      status:
        n === 0
          ? 'nothing to review: every change was rejected or not supported'
          : auto
            ? 'applied automatically (the user allowed this); they can undo it'
            : 'waiting for the user to review in DeskCut',
      accepted: stored.changes.map((c) => ({ title: c.title, ...(c.detail ? { detail: c.detail } : {}) })),
      rejected,
      notSupportedYet: stored.unsupported,
      length: { before: formatTime(before), after: formatTime(after) },
    });
  }

  /** Waveform peaks from the file made at import; cached per file. */
  private peaksFor(item: MediaItem): Peaks | null {
    const path = item.waveformPath;
    if (!path) return null;
    if (!this.peaks.has(path)) this.peaks.set(path, readPeaks(path));
    return this.peaks.get(path) ?? null;
  }
}

export function readPeaks(path: string): Peaks | null {
  try {
    const w = JSON.parse(readFileSync(path, 'utf8')) as Partial<WaveformData>;
    if (w.version !== 1 || typeof w.data !== 'string' || !w.peaksPerSecond) return null;
    return { peaksPerSecond: w.peaksPerSecond, data: new Uint8Array(Buffer.from(w.data, 'base64')) };
  } catch {
    return null;
  }
}

function text(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** `{ key: value }` only when value is defined (keeps exactOptionalPropertyTypes happy). */
function opt<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}
