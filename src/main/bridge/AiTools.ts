import { readFileSync } from 'node:fs';
import { boardToMarkdown, checkedByDeskCut, cleanBoard, isEmptyBoard } from '@shared/board/board';
import type { AiSnapshot } from '@shared/ipc';
import { describeCapabilities, describeProject, describeTimeline, findVersion } from '@shared/mcp/describe';
import { applyChanges, checkChanges, readChanges } from '@shared/ai/edits';
import { createId } from '@shared/id';
import { BUILTIN_RECIPES } from '@shared/recipes/builtins';
import {
  expandRecipe,
  parseRecipe,
  parseRecipes,
  type Recipe,
  type RecipeArgs,
} from '@shared/recipes/recipe';
import { evalMotion } from '@shared/motion/evalMotion';
import { ANIMATED_CHANNELS } from '@shared/motion/MotionSpec';
import { parseMotionSpec } from '@shared/motion/parseMotionSpec';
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
import type { Proposal, ProposedChange, UnsupportedRequest } from '@shared/types/proposals';
import {
  DEFAULT_KIT,
  STYLE_LABELS,
  describeValue,
  parseKit,
  styleOf,
  type BrandKit,
} from '@shared/style/brandKit';
import type { AspectRatio, ProjectBoard } from '@shared/types/project';
import type { Clip } from '@shared/types/project';
import type { SpeechSettings } from '@shared/ipc';
import { phrasesForRow, rowMedia, speechRows, type Transcript } from '@shared/speech/transcript';
import type { SpeechService } from '../speech/SpeechService';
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
  /** P9: recipes kept for all projects (Settings). */
  globalRecipes?: () => Recipe[];
  /** P9: hands a recipe the AI saved to the app, which keeps it. */
  saveRecipe?: (recipe: Recipe, scope: 'project' | 'all') => void;
  /** P10: hands a board the AI filled in to the app, which saves it. */
  setBoard?: (board: ProjectBoard) => void;
  /** Hands a drafted kit to the app; the user saves or skips it. */
  proposeKit?: (kit: BrandKit) => void;
  /** Path of the drawn picture of a text clip, when the app has drawn it. */
  textImage?: (clip: Clip, project: Project, aspect: AspectRatio) => string | null;
  /** Local speech-to-text (P6b). */
  speech?: SpeechService;
  speechSettings?: () => SpeechSettings;
  now?: () => Date;
}

/** A reason the AI can read and pass on to the user. */
class ToolError extends Error {}

const PERMISSION_TEXT: Record<keyof AiPermissions, string> = {
  readTimeline: 'reading the timeline',
  soundLevels: 'listening to sound levels',
  frames: 'looking at still frames',
  speech: "reading what's said",
  autoApply: 'applying edits',
  boardFirst: 'editing without a plan on the board',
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
        case 'propose_short':
          return this.proposeShort(args, client);
        case 'get_transcript':
          return this.getTranscript(args);
        case 'get_brand_kit':
          return this.getBrandKit();
        case 'propose_brand_kit':
          return this.proposeBrandKit(args);
        case 'check_motion':
          return this.checkMotion(args);
        case 'apply_recipe':
          return this.applyRecipe(args, client);
        case 'save_recipe':
          return this.saveRecipe(args);
        case 'get_board':
          return this.getBoard();
        case 'set_board':
          return this.setBoard(args);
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
      case 'deskcut://recipes': {
        const { project } = this.open();
        this.deps.log('Read the recipes');
        return json(this.describeRecipes(project));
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
        `The user turned off ${PERMISSION_TEXT[permission]} for this project (DeskCut → Settings → This project → What your AI can do).`,
      );
    }
    return { project, missing };
  }

  /* Speech (P6b) */

  /** The cached transcript of a file, with the user's model and language. */
  private transcriptOf(item: MediaItem | undefined): Transcript | null {
    if (!item?.fingerprint || !this.deps.speech) return null;
    const { model, language } = this.speechSettings();
    return this.deps.speech.cached(item.fingerprint, model, language);
  }

  private speechSettings(): SpeechSettings {
    return this.deps.speechSettings?.() ?? { model: 'base', language: 'auto' };
  }

  /**
   * Starts writing down files that aren't done yet (when the engine is set up). Returns what
   * is still missing, in words the AI can pass on.
   */
  private startMissing(items: readonly MediaItem[]): { waiting: string[]; note?: string } {
    const missing = items.filter((m) => !this.transcriptOf(m));
    if (missing.length === 0 || !this.deps.speech) return { waiting: [] };
    const { model, language } = this.speechSettings();
    const status = this.deps.speech.status();
    const names = missing.map((m) => m.name ?? m.path);
    if (status.engine !== 'ready' || !status.models[model])
      return {
        waiting: names,
        note:
          status.engine === 'unsupported'
            ? 'Speech-to-text is not available on this computer yet.'
            : "Speech-to-text isn't set up yet. Ask the user to turn on Auto captions in DeskCut's Text panel once (it downloads the speech engine), then try again.",
      };
    for (const m of missing)
      if (m.fingerprint)
        void this.deps.speech
          .transcribe({ path: m.path, fingerprint: m.fingerprint }, model, language)
          .catch(() => undefined);
    return {
      waiting: names,
      note: 'DeskCut is writing down the speech in these files now (about 1–2 minutes per 10 minutes of talk on this PC). Call get_transcript again in a while.',
    };
  }

  private getTranscript(args: Args): ToolResult {
    const { project } = this.open('speech');
    const version = findVersion(project, str(args['version']));
    const rowArg = str(args['row']);
    const rows = speechRows(version, project.media).filter(
      (r) => !rowArg || r.id === rowArg || r.name.toLowerCase() === rowArg.toLowerCase(),
    );
    if (rows.length === 0)
      throw new ToolError(
        rowArg ? `No row with sound called "${rowArg}".` : 'Nothing on the timeline has sound to write down.',
      );
    const byId = new Map(project.media.map((m) => [m.id, m]));
    const from = num(args['from']) ?? 0;
    const to = num(args['to']) ?? Number.POSITIVE_INFINITY;
    const files = [
      ...new Map(rows.flatMap((r) => rowMedia(r, project.media)).map((m) => [m.id, m])).values(),
    ];
    const pending = this.startMissing(files);
    let total = 0;
    const out = rows.map((row) => {
      const lines = phrasesForRow(row, (id) => this.transcriptOf(byId.get(id))).filter(
        (p) => p.end > from && p.start < to,
      );
      const shown = lines.slice(0, Math.max(0, 800 - total));
      total += shown.length;
      return {
        row: row.name,
        rowId: row.id,
        lines: shown.map((p) => ({ start: p.start, end: p.end, at: formatTime(p.start), text: p.text })),
        ...(shown.length < lines.length
          ? { more: `${lines.length - shown.length} more lines: ask with from/to` }
          : {}),
      };
    });
    this.deps.log('Read what was said');
    return text({
      note: 'Times are on the timeline (seconds). Written down on this PC; names and rare words can be wrong.',
      rows: out,
      ...(pending.waiting.length ? { notWrittenDownYet: pending.waiting, status: pending.note } : {}),
    });
  }

  /**
   * The AI's `add_captions {row?}` becomes caption lines from the transcript (set_captions),
   * so Review shows exactly what will be added. Changes that can't be expanded are rejected.
   */
  private expandCaptions(
    project: Project,
    version: Version,
    raw: unknown,
  ): { raw: unknown; rejected: UnsupportedRequest[] } {
    if (!Array.isArray(raw)) return { raw, rejected: [] };
    const rejected: UnsupportedRequest[] = [];
    const byId = new Map(project.media.map((m) => [m.id, m]));
    const kept = raw.filter((change: unknown, i) => {
      const c = (change ?? {}) as Record<string, unknown>;
      if (!Array.isArray(c['ops'])) return true;
      const title = typeof c['title'] === 'string' ? c['title'] : `Change ${i + 1}`;
      try {
        c['ops'] = (c['ops'] as unknown[]).map((o) => {
          const op = (o ?? {}) as Record<string, unknown>;
          if (op['op'] !== 'add_captions' && op['op'] !== 'auto_captions') return o;
          if (!this.deps.speech) throw new ToolError('Automatic captions are not available in this version.');
          if (project.ai?.speech === false)
            throw new ToolError(`The user turned off ${PERMISSION_TEXT.speech} for this project.`);
          const rows = speechRows(version, project.media);
          const ref = str(op['row']);
          const row = ref
            ? rows.find((r) => r.id === ref || r.name.toLowerCase() === ref.toLowerCase())
            : rows[0];
          if (!row)
            throw new ToolError(
              ref ? `No row with sound called "${ref}".` : 'Nothing on the timeline has sound to caption.',
            );
          const pending = this.startMissing(rowMedia(row, project.media));
          if (pending.waiting.length)
            throw new ToolError(pending.note ?? 'The speech is not written down yet.');
          const phrases = phrasesForRow(row, (id) => this.transcriptOf(byId.get(id)));
          if (phrases.length === 0) throw new ToolError(`No speech found in "${row.name}".`);
          return { op: 'set_captions', from: row.id, phrases };
        });
        return true;
      } catch (error) {
        rejected.push({ title, reason: error instanceof Error ? error.message : String(error) });
        return false;
      }
    });
    return { raw: kept, rejected };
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

  /** Dry run of a motion the AI wants to build: what DeskCut would keep, and where it ends up. */
  private checkMotion(args: Args): ToolResult {
    const parsed = parseMotionSpec(args['motion']);
    this.deps.log('Checked a motion');
    if (!parsed.spec)
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, problems: parsed.issues }, null, 2) }],
        isError: true,
      };
    const spec = parsed.spec;
    const round = (v: number): number => Math.round(v * 1000) / 1000;
    const steps = [0, 0.25, 0.5, 0.75, 1];
    const keyframes = Object.fromEntries(
      (['in', 'out'] as const)
        .filter((phase) => spec[phase])
        .map((phase) => [
          phase,
          steps.map((p) => {
            const pose = evalMotion(spec, phase, p);
            return {
              progress: p,
              ...Object.fromEntries(ANIMATED_CHANNELS.map((ch) => [ch, round(pose[ch])])),
            };
          }),
        ]),
    );
    return text({
      ok: true,
      motion: spec,
      notes: parsed.issues,
      keyframes,
      use: 'Pass this as "motion" in an add_transition edit (propose_edits). It plays "out" on the clip before the cut and "in" on the clip after.',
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

  /* Recipes (P9) */

  private recipesOf(project: Project): Array<{ recipe: Recipe; scope: 'project' | 'all' | 'builtin' }> {
    const out: Array<{ recipe: Recipe; scope: 'project' | 'all' | 'builtin' }> = [];
    const add = (list: readonly Recipe[], scope: 'project' | 'all' | 'builtin'): void => {
      for (const recipe of list) if (!out.some((o) => o.recipe.id === recipe.id)) out.push({ recipe, scope });
    };
    add(parseRecipes(project.recipes), 'project');
    add(this.deps.globalRecipes?.() ?? [], 'all');
    add(BUILTIN_RECIPES, 'builtin');
    return out;
  }

  private describeRecipes(project: Project): unknown {
    return {
      how: 'apply_recipe {recipe: id, args: {param: value}} fills the blanks and proposes the steps as one change. clip params take clip ids from get_timeline; time params take timeline seconds.',
      blanks:
        '{{param}}; {{at+0.8}} or {{at+length-0.5}} for time/number params; {{clip.start}}, {{clip.end}}, {{clip.length}} for clip params; {{new:name}} = a clip a step makes ("id" in add_text, add_clip, duplicate_clip), used as "clip" in later steps.',
      save: 'When the user likes a combination you built, offer save_recipe {recipe, scope project|all}.',
      recipes: this.recipesOf(project).map(({ recipe, scope }) => ({
        id: recipe.id,
        name: recipe.name,
        description: recipe.description,
        where:
          scope === 'builtin'
            ? 'built in'
            : scope === 'all'
              ? 'saved for all projects'
              : 'saved in this project',
        params: recipe.params,
        steps: recipe.steps,
      })),
    };
  }

  private applyRecipe(args: Args, client: string | null): ToolResult {
    const { project } = this.open();
    const step = this.planStep(project, args);
    const version = findVersion(project, str(args['version']));
    const id = str(args['recipe']);
    const found = this.recipesOf(project).find((r) => r.recipe.id === id);
    if (!found)
      throw new ToolError(
        `No recipe "${id ?? ''}". Recipes: ${this.recipesOf(project)
          .map((r) => r.recipe.id)
          .join(', ')} (see deskcut://recipes).`,
      );
    const raw = args['args'];
    const values = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as RecipeArgs;
    let ops: Array<Record<string, unknown>>;
    try {
      ops = expandRecipe(found.recipe, values, version);
    } catch (error) {
      throw new ToolError(error instanceof Error ? error.message : String(error));
    }
    const proposal = this.check(
      project,
      version,
      {
        id: createId('prop'),
        versionId: version.id,
        summary: str(args['summary'])?.slice(0, 160) ?? found.recipe.name,
        request: `Recipe: ${found.recipe.name}`,
        createdAt: (this.deps.now?.() ?? new Date()).toISOString(),
        ...opt('client', client ?? undefined),
        changes: [],
        unsupported: [],
        status: 'pending',
      },
      [{ title: found.recipe.name, ops }],
    );
    const result = this.reply(project, version, proposal, 'Proposed');
    if (proposal.changes.length > 0) this.markStep(project, step);
    return result;
  }

  /* Board (P10) */

  private getBoard(): ToolResult {
    const { project } = this.open();
    this.deps.log('Read the board');
    const board = cleanBoard(project.board);
    const { pictures, ...words } = board;
    const out = {
      // Picture data is long and unreadable as text; the AI gets each picture's note.
      board: pictures ? { ...words, pictureNotes: pictures.map((p) => p.note) } : words,
      empty: isEmptyBoard(board),
      cantDoYet: checkedByDeskCut(project),
      editMd: boardToMarkdown(project),
      ...(isEmptyBoard(board)
        ? {
            hint: 'The board is empty. Look at the footage, ask the user what they want, then fill it in with set_board.',
          }
        : {}),
    };
    return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] };
  }

  private setBoard(args: Args): ToolResult {
    const { project } = this.open();
    if (!this.deps.setBoard) throw new ToolError('This version of DeskCut cannot save the board.');
    const raw = args['board'];
    if (!raw || typeof raw !== 'object')
      throw new ToolError('"board" must be an object with the fields to set.');
    const patch = cleanBoard(raw);
    const sent = Object.keys(raw as Record<string, unknown>);
    const kept = Object.keys(patch);
    const dropped = sent.filter((k) => !kept.includes(k) && k !== 'updatedAt' && k !== 'updatedBy');
    if (kept.length === 0)
      throw new ToolError('Nothing to save: send at least one known field with a value.');
    const board = cleanBoard({
      ...cleanBoard(project.board),
      ...patch,
      updatedAt: (this.deps.now?.() ?? new Date()).toISOString(),
      updatedBy: 'ai',
    });
    this.deps.setBoard(board);
    this.deps.log('Updated the board');
    const out = {
      saved: kept.filter((k) => k !== 'updatedAt' && k !== 'updatedBy'),
      ...(dropped.length ? { ignored: dropped, why: 'unknown or empty fields' } : {}),
      note: 'Saved. The user sees it on the board in DeskCut and can change it or undo your change.',
    };
    return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] };
  }

  private saveRecipe(args: Args): ToolResult {
    this.open();
    if (!this.deps.saveRecipe) throw new ToolError('This version of DeskCut cannot save recipes.');
    const scope = str(args['scope']) === 'all' ? 'all' : 'project';
    let recipe: Recipe;
    try {
      recipe = parseRecipe(args['recipe'], 'ai');
    } catch (error) {
      throw new ToolError(
        `That recipe can't be saved: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    this.deps.saveRecipe(recipe, scope);
    this.deps.log(`Saved the recipe “${recipe.name}”`);
    return {
      content: [
        {
          type: 'text',
          text: `Saved “${recipe.name}” (id "${recipe.id}") ${scope === 'all' ? 'for all projects' : 'in this project'}. Use it with apply_recipe {recipe: "${recipe.id}", args: {${recipe.params.map((p) => p.name).join(', ')}}}. The user can rename or remove it in Transitions → Recipes.`,
        },
      ],
    };
  }

  /**
   * Edits follow the plan: the board must have steps (unless the user turned that off), and a
   * proposal is for one step, by number or the one marked next. Throws with what to do instead.
   */
  private planStep(project: Project, args: Args): number | null {
    if ({ ...DEFAULT_AI_PERMISSIONS, ...project.ai }.boardFirst === false) return null;
    const steps = cleanBoard(project.board).steps ?? [];
    if (steps.length === 0)
      throw new ToolError(
        'Plan first: this project has no steps on its board. Look at the footage, ask the user what they want, then call set_board with a goal and steps (one step per set of edits). After that, propose edits for one step at a time with "step".',
      );
    const asked = num(args['step']);
    if (asked !== undefined) {
      const index = Math.round(asked) - 1;
      if (!steps[index]) throw new ToolError(`"step" must be 1 to ${steps.length}.`);
      return index;
    }
    const next = steps.findIndex((s) => s.state === 'next');
    const open = next >= 0 ? next : steps.findIndex((s) => s.state === 'later');
    if (open < 0)
      throw new ToolError(
        'Every step on the board is done or waiting for review. Add a step with set_board first, then propose edits for it.',
      );
    return open;
  }

  /** Marks the step a proposal is for as waiting for review, so the board shows where things are. */
  private markStep(project: Project, index: number | null): void {
    if (index === null || !this.deps.setBoard) return;
    const board = cleanBoard(project.board);
    const steps = (board.steps ?? []).map((s, i) => (i === index ? { ...s, state: 'review' as const } : s));
    this.deps.setBoard(
      cleanBoard({
        ...board,
        steps,
        updatedAt: (this.deps.now?.() ?? new Date()).toISOString(),
        updatedBy: 'ai',
      }),
    );
  }

  private proposeEdits(args: Args, client: string | null): ToolResult {
    const { project } = this.open();
    const step = this.planStep(project, args);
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
    const result = this.reply(project, version, proposal, 'Proposed');
    if (proposal.changes.length > 0) this.markStep(project, step);
    return result;
  }

  /**
   * A new version from moments of an existing one (e.g. "a 60 s Short from the best 3 moments").
   * Each moment is one checkbox in Review; applying makes the version, the original stays.
   */
  private proposeShort(args: Args, client: string | null): ToolResult {
    const { project } = this.open();
    const step = this.planStep(project, args);
    const version = findVersion(project, str(args['version']));
    const length = versionDuration(version);
    const raw = Array.isArray(args['moments']) ? args['moments'] : [];
    if (raw.length === 0 || raw.length > 20)
      throw new ToolError('"moments" must list 1 to 20 stretches {from, to, title}.');
    const shape = str(args['shape']) ?? '9:16';
    if (shape !== '9:16' && shape !== '16:9' && shape !== '1:1')
      throw new ToolError('"shape" must be 9:16, 16:9 or 1:1.');
    const layout = str(args['layout']);
    if (layout && layout !== 'camera-top' && layout !== 'no-camera' && layout !== 'split')
      throw new ToolError('"layout" must be camera-top, no-camera or split.');
    const rejected: UnsupportedRequest[] = [];
    const changes: ProposedChange[] = [];
    raw.forEach((m: unknown, i) => {
      const o = (m ?? {}) as Args;
      const from = num(o['from']);
      const to = num(o['to']);
      const title = str(o['title'])?.slice(0, 120) ?? `Moment ${i + 1}`;
      if (from === undefined || to === undefined || to - from < 0.5) {
        rejected.push({ title, reason: 'Each moment needs "from" and "to", at least 0.5 s apart.' });
        return;
      }
      if (from < 0 || to > length + 1e-6) {
        rejected.push({ title, reason: `Outside the video (0–${length.toFixed(2)} s).` });
        return;
      }
      changes.push({
        id: createId('chg'),
        title,
        detail: `${formatTime(from)}–${formatTime(to)}`,
        ops: [{ op: 'keep', from, to }],
      });
    });
    const proposal: Proposal = {
      id: createId('prop'),
      versionId: version.id,
      summary: str(args['summary'])?.slice(0, 160) ?? `${shape} version`,
      ...opt('request', str(args['request'])?.slice(0, 500)),
      createdAt: (this.deps.now?.() ?? new Date()).toISOString(),
      ...opt('client', client ?? undefined),
      changes,
      unsupported: [],
      status: 'pending',
      newVersion: {
        name: str(args['name'])?.slice(0, 60) ?? (shape === '9:16' ? 'Short' : `${version.name} ${shape}`),
        aspect: shape,
        ...(layout ? { layout: layout as 'camera-top' | 'no-camera' | 'split' } : {}),
      },
    };
    if (changes.length > 0) {
      this.deps.propose(proposal);
      this.markStep(project, step);
    }
    const total = changes.reduce(
      (n, c) =>
        n + (c.ops[0] as { from: number; to: number }).to - (c.ops[0] as { from: number; to: number }).from,
      0,
    );
    this.deps.log(
      `Proposed a ${shape} version with ${changes.length} moment${changes.length === 1 ? '' : 's'}`,
    );
    return text({
      proposalId: proposal.id,
      status: changes.length
        ? 'waiting for the user to review in DeskCut (applying makes a new version; the original stays)'
        : 'nothing to review',
      accepted: changes.map((c) => ({ title: c.title, detail: c.detail })),
      rejected,
      length: `about ${formatTime(total)} (overlapping moments count once)`,
      next: 'After the user makes it, you can edit the new version with propose_edits (version = its name), e.g. set_focus or add_text.',
    });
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
  ): Proposal & { rejected: UnsupportedRequest[]; notes: UnsupportedRequest[] } {
    const expanded = this.expandCaptions(project, version, raw);
    const read = readChanges(expanded.raw);
    const checked = checkChanges(project, version, read.changes);
    return {
      ...base,
      changes: checked.accepted,
      unsupported: read.unsupported,
      rejected: [...expanded.rejected, ...read.invalid, ...checked.rejected],
      notes: read.notes,
    };
  }

  private reply(
    project: Project,
    version: Version,
    proposal: Proposal & { rejected: UnsupportedRequest[]; notes: UnsupportedRequest[] },
    verb: string,
  ): ToolResult {
    const { rejected, notes, ...stored } = proposal;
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
      ...(notes.length ? { adjusted: notes } : {}),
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
