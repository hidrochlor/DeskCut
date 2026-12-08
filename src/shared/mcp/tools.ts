/**
 * The tools and resources DeskCut offers to AI apps over MCP. Shared by the MCP program
 * (which lists them even while DeskCut is closed) and the app (which runs them).
 * Add new tools here; never change what an existing tool's arguments mean.
 */
import { SUPPORTED_OPS } from '../ai/ops';

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
  annotations?: { readOnlyHint?: boolean; openWorldHint?: boolean };
}

export interface ResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

const timeRange = {
  from: { type: 'number', minimum: 0, description: 'Start, in seconds on the timeline. Default: 0.' },
  to: { type: 'number', minimum: 0, description: 'End, in seconds on the timeline. Default: the end.' },
};
const version = {
  version: {
    type: 'string',
    description: 'Version id or name (e.g. "Full cut"). Default: the version open in the editor.',
  },
};
const readOnly = { readOnlyHint: true, openWorldHint: false };

export const READ_TOOLS: readonly ToolDefinition[] = [
  {
    name: 'get_project',
    title: 'Project overview',
    description:
      'The project open in DeskCut: name, what it is, versions (length, shape), imported files and what the AI may do. Start here.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: readOnly,
  },
  {
    name: 'get_timeline',
    title: 'Timeline',
    description:
      'Every row and clip of a version: which file, where it sits on the timeline (start/end, seconds), which part of the file it uses (in/out), position and size in the frame, volume, hidden/locked rows. Rows are listed top to bottom; higher picture rows show on top.',
    inputSchema: { type: 'object', properties: { ...version }, additionalProperties: false },
    annotations: readOnly,
  },
  {
    name: 'get_audio_levels',
    title: 'Sound levels',
    description:
      'How loud the timeline is over time (all audible rows together, in dB, 0 = loudest) and the quiet stretches. Useful to find pauses, dead air and loud moments. You cannot hear the sound; this is the measured level.',
    inputSchema: {
      type: 'object',
      properties: {
        ...version,
        ...timeRange,
        every: { type: 'number', minimum: 0.1, description: 'Seconds per row of the table. Default: 1.' },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: 'get_scene_changes',
    title: 'Scene changes',
    description:
      'Times where the picture changes a lot (a cut, a new scene, a big movement), found by comparing frames. Takes a few seconds per minute of video.',
    inputSchema: {
      type: 'object',
      properties: {
        ...version,
        ...timeRange,
        sensitivity: {
          type: 'number',
          minimum: 0.05,
          maximum: 0.9,
          description: 'Lower finds more changes. Default: 0.35.',
        },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: 'get_transcript',
    title: "What's said",
    description:
      'What is said on the timeline, written down on this PC (speech-to-text), as short lines with timeline times. ' +
      'Use it to find topics, mistakes, "um"s and good quotes, and to place titles. If a file is not written down yet, DeskCut starts it and tells you to ask again.',
    inputSchema: {
      type: 'object',
      properties: {
        ...version,
        ...timeRange,
        row: { type: 'string', description: 'Only this row (name or id). Default: every row with sound.' },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: 'get_frames',
    title: 'Still frames',
    description:
      'Still images of the timeline as it will look when exported (all rows stacked), at the times you ask for. At most 12 per call. Give "times", or "from"/"to" with "every".',
    inputSchema: {
      type: 'object',
      properties: {
        ...version,
        times: {
          type: 'array',
          items: { type: 'number', minimum: 0 },
          maxItems: 12,
          description: 'Exact times in seconds.',
        },
        ...timeRange,
        every: {
          type: 'number',
          minimum: 0.5,
          description: 'With from/to: one frame every this many seconds.',
        },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
  },
];

const opSchema = {
  type: 'object',
  properties: {
    op: {
      type: 'string',
      // Every edit DeskCut reads (one list, shared with the checker).
      enum: [...SUPPORTED_OPS],
    },
    from: { type: 'number', description: 'delete_range: start (s).' },
    to: { type: 'number', description: 'delete_range: end (s).' },
    ripple: { type: 'boolean', description: 'delete_range: close the gap (default true).' },
    at: { type: 'number', description: 'split: time (s).' },
    rows: {
      type: 'array',
      items: { type: 'string' },
      description: 'split: row names or ids (default: all unlocked rows).',
    },
    clip: {
      type: 'string',
      description: 'Clip id from get_timeline (or an "id" an earlier edit in the change gave).',
    },
    id: {
      type: 'string',
      description:
        'add_clip / add_text / duplicate_clip: name for the new clip (3–60 letters, digits, _ or -).',
    },
    above: {
      type: 'string',
      description: 'duplicate_clip: put the copy’s row above this row (name or id) or above this clip’s row.',
    },
    start: {
      type: 'number',
      description: 'trim_clip: new start on the timeline; move_clip / add_clip: where it starts (s).',
    },
    end: { type: 'number', description: 'trim_clip: new end on the timeline (s).' },
    row: { type: 'string', description: 'Row name or id. add_captions: the row whose speech to caption.' },
    layout: {
      type: 'string',
      enum: ['full', 'corner', 'side_by_side', 'camera-top', 'no-camera', 'split'],
      description:
        'set_clip: full|corner|side_by_side. set_layout (9:16 versions): camera-top|no-camera|split.',
    },
    x: { type: 'number', minimum: -0.5, maximum: 1.5 },
    y: { type: 'number', minimum: -0.5, maximum: 1.5 },
    scale: { type: 'number', minimum: 0.05, maximum: 4 },
    volume: { type: 'number', minimum: 0, maximum: 2 },
    file: { type: 'string', description: 'add_clip: imported file name or id.' },
    kind: {
      type: 'string',
      enum: ['video', 'sound', 'text', 'title', 'caption', 'callout'],
      description: 'add_row: video|sound|text. add_text / set_text: title|caption|callout.',
    },
    name: { type: 'string' },
    hidden: { type: 'boolean' },
    shape: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
    text: {
      type: 'string',
      description: 'add_text / set_text: the words. In captions, *star* words to highlight them.',
    },
    length: { type: 'number', description: 'add_text: seconds on screen (default 3).' },
    type: {
      type: 'string',
      description:
        'add_transition: a built-in name (fade, slide-left, slide-right, slide-up, slide-down, zoom).',
    },
    motion: {
      type: 'object',
      description:
        'add_transition: a motion you made instead of a built-in (see deskcut://capabilities, transitions, motionFormat). Check it first with check_motion.',
    },
    duration: { type: 'number', description: 'add_transition: total seconds (default 0.6).' },
    fadeIn: { type: 'number', description: 'set_sound: seconds the sound fades in (0 = none, up to 10).' },
    fadeOut: { type: 'number', description: 'set_sound: seconds the sound fades out (0 = none, up to 10).' },
    duck: { type: 'boolean', description: 'set_sound: lower this clip (music) while someone talks.' },
    denoise: { type: 'boolean', description: 'set_sound: clean up background noise (best for mic rows).' },
    look: {
      type: 'object',
      description:
        'set_look: radius 0..0.5 (rounded corners), opacity 0..1, brightness/contrast 0.5..1.5, saturation 0..2, warmth -1..1. 1 (0 for radius/warmth) = unchanged.',
    },
    crop: {
      type: 'object',
      description: 'set_look: trim the picture edges, {left, right, top, bottom}, each 0..0.45 of its size.',
    },
    frames: {
      type: 'array',
      maxItems: 64,
      items: {
        type: 'object',
        properties: {
          at: { type: 'number', description: 'Timeline seconds (inside the clip).' },
          x: {
            type: 'number',
            minimum: -2,
            maximum: 2,
            description: 'Move right, as a fraction of the frame width.',
          },
          y: {
            type: 'number',
            minimum: -2,
            maximum: 2,
            description: 'Move down, as a fraction of the frame height.',
          },
          scale: { type: 'number', minimum: 0, maximum: 4, description: '1 = its normal size.' },
          opacity: { type: 'number', minimum: 0, maximum: 1 },
          rotation: { type: 'number', minimum: -360, maximum: 360, description: 'Degrees, clockwise.' },
          blur: { type: 'number', minimum: 0, maximum: 0.1, description: 'Fraction of the frame height.' },
          ease: { type: 'string', enum: ['linear', 'in', 'out', 'inOut', 'outBack', 'inBack'] },
        },
        required: ['at'],
      },
      description:
        'set_keyframes: poses over time for a picture or text clip, replacing its keyframes ([] removes them). Channels left out of a frame keep animating between the frames that set them.',
    },
    mask: {
      type: ['object', 'null'],
      description:
        'set_mask: {kind "edge"|"rect", angle?, at?, left?, top?, width?, height?, feather?, invert?, frames? [{time, at?, left?, top?, width?, height?, feather?, ease?}]} or null to remove. ' +
        'edge keeps the side "angle" points to (CSS degrees: 0 up, 90 right, 180 down, 270 left), "at" is where the line sits along it, 0..1. rect keeps a box (fractions of the picture). feather softens (0..0.5). frames animate it (time = timeline seconds).',
    },
    keys: {
      type: 'array',
      maxItems: 200,
      items: {
        type: 'object',
        properties: { at: { type: 'number' }, x: { type: 'number', minimum: 0, maximum: 1 } },
        required: ['at', 'x'],
      },
      description:
        'set_focus: where the crop looks over time: at = timeline seconds, x = 0 (left of the picture) .. 1 (right).',
    },
  },
  required: ['op'],
};

const changesSchema = {
  type: 'array',
  minItems: 1,
  maxItems: 50,
  description: 'One entry per thing the user can accept or reject on its own.',
  items: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short, in plain words, e.g. "Remove 4 slow stretches".' },
      detail: { type: 'string', description: 'Optional extra line, e.g. which moments.' },
      requested: {
        type: 'string',
        description: 'The user\'s words when you used the closest thing DeskCut has (e.g. "fade in left").',
      },
      ops: { type: 'array', minItems: 1, items: opSchema },
    },
    required: ['title', 'ops'],
  },
};

const EDIT_HELP =
  'Edits (all times in seconds on the timeline as it is now, from get_timeline; DeskCut orders them so earlier cuts do not shift later times): ' +
  'Rows: a higher row shows in front, only where clips overlap in time. The bottom video row is Main (main: true in get_timeline), the story: put the story there, B-roll and overlays on rows above. ' +
  'A clip placed where its row already has a clip keeps its time and goes on the row above (made if needed); nothing is overwritten. Sound rows all play together. ' +
  'delete_range {from,to,ripple?} removes a stretch from every row and closes the gap; ' +
  'split {at,rows?}; trim_clip {clip,start?,end?}; move_clip {clip,start,row?}; delete_clip {clip}; ' +
  'set_clip {clip, layout? full|corner|side_by_side, x?, y?, scale?, volume? 0..2}; ' +
  'add_clip {file,start,row?,id?} (no row: Main); add_row {kind,name?}; set_row {row,hidden}; set_shape {shape}; ' +
  'duplicate_clip {clip, above?, id?} copies a clip onto a new row (same timing, look, keyframes, mask), right above its row or above "above" (a row, or a clip whose row it means). ' +
  '"id" on add_clip, add_text or duplicate_clip names the new clip so later edits in the same change can use it as "clip". ' +
  'add_text {text, start, length?, kind? title|caption|callout, row?, id?} (styled by the brand kit; *stars* highlight words in captions); set_text {clip, text?, kind?}. ' +
  'add_captions {row?} captions everything said in a row (default: the first row with sound) on its own "Captions" row, from the transcript DeskCut makes on this PC. ' +
  'In 9:16 versions: set_layout {layout camera-top|no-camera|split}; set_focus {clip, x? | keys [{at, x}]} aims the crop of a picture in its strip (x 0..1 of the picture; keys make it move with the action). ' +
  'add_transition {row, at, type | motion, duration?} puts a transition at a cut (a time where one clip ends and the next starts on that row; also the very start or end of a row). ' +
  'If DeskCut has no built-in that matches what the user wants (e.g. "morph in right, fly out top-left"), build it as a motion (see capabilities) and send it as "motion". ' +
  'set_sound {clip, volume?, fadeIn?, fadeOut?, duck?, denoise?}: fades in seconds; duck lowers music while someone talks; denoise cleans up hiss and hum. ' +
  'set_look {clip, look?, crop?}: rounded corners, see-through, colour fix, trimmed edges (pictures only). ' +
  'set_mask {clip, mask {kind edge|rect, …} | null} hides part of a picture or text (wipes, reveals, a box); see capabilities.masks. To tuck text behind part of a shot, copy the shot to a row above the text and mask the copy (e.g. keep below the horizon). ' +
  'set_keyframes {clip, frames [{at, x?, y?, scale?, opacity?, rotation?, blur?, ease?}]} animates a picture or text over the clip (Ken Burns, slide a title in, fade a logo, tilt, blur into focus); x/y are offsets from where it normally sits (fractions of the frame), scale 1 = normal; rotation is degrees clockwise, blur 0..0.1 of the frame height; ease is how it arrives at that frame. Transitions still play on top. ' +
  'Speed changes and other effects are not available yet: say so instead of faking them. ' +
  'Follow the editing rules from get_brand_kit.';

export const STYLE_TOOLS: readonly ToolDefinition[] = [
  {
    name: 'get_brand_kit',
    title: 'Brand kit',
    description:
      "The user's brand kit (fonts, colours, title and caption style, editing rules) and this video's changes to it. Follow the editing rules that are on.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: readOnly,
  },
  {
    name: 'propose_brand_kit',
    title: 'Draft the brand kit',
    description:
      'After asking the user about their videos (who they are for, the feel, colours, how they like edits), send a draft brand kit. ' +
      'DeskCut shows it with their answers; they save it or ask you to change it. Only include what you want to set. ' +
      'Fonts: Space Grotesk, Inter, Bitter, JetBrains Mono. Colours as #rrggbb. Sizes are fractions of the frame height (title ~0.06–0.1, caption ~0.05–0.07).',
    inputSchema: {
      type: 'object',
      properties: {
        answers: {
          type: 'array',
          maxItems: 12,
          items: {
            type: 'object',
            properties: { q: { type: 'string' }, a: { type: 'string' } },
            required: ['q', 'a'],
          },
          description: 'The questions you asked and what the user said, in short.',
        },
        kit: {
          type: 'object',
          properties: {
            headingFont: { type: 'string', enum: ['Space Grotesk', 'Inter', 'Bitter', 'JetBrains Mono'] },
            bodyFont: { type: 'string', enum: ['Space Grotesk', 'Inter', 'Bitter', 'JetBrains Mono'] },
            accent: { type: 'string' },
            highlight: { type: 'string' },
            textColor: { type: 'string' },
            titleSize: { type: 'number' },
            titleUppercase: { type: 'boolean' },
            titleUnderline: { type: 'boolean' },
            titlePosition: { type: 'string', enum: ['top', 'middle', 'bottom'] },
            captionLook: { type: 'string', enum: ['bold-pop', 'plain', 'boxed'] },
            captionSize: { type: 'number' },
            captionPosition: { type: 'string', enum: ['top', 'middle', 'bottom'] },
            rules: {
              type: 'array',
              items: { type: 'string' },
              maxItems: 20,
              description: 'Editing rules in plain words.',
            },
          },
        },
      },
      required: ['kit'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
  },
];

export const MOTION_TOOLS: readonly ToolDefinition[] = [
  {
    name: 'check_motion',
    title: 'Check a motion',
    description:
      'Dry run for a transition or animation you made up: DeskCut reads your motion, says what it kept or changed, and shows where the picture is at 0, 25, 50, 75 and 100% of each phase. ' +
      'Nothing changes in the project. When it looks right, send it as "motion" in an add_transition edit. ' +
      'Format: {name, in?: {dur, ease, from, to}, out?: {...}}. "out" plays on the clip before the cut, "in" on the clip after. ' +
      'from/to are poses with x, y (fractions of the frame, 1 = a whole frame), scale (1 = normal), opacity (0..1), rotation (degrees clockwise), blur (0..0.1 of the frame height); anything left out stays at rest. ' +
      'ease: linear, in, out, inOut, outBack, inBack. No code or expressions.',
    inputSchema: {
      type: 'object',
      properties: { motion: { type: 'object', description: 'The motion to check.' } },
      required: ['motion'],
      additionalProperties: false,
    },
    annotations: readOnly,
  },
];

export const EDIT_TOOLS: readonly ToolDefinition[] = [
  {
    name: 'propose_edits',
    title: 'Propose edits',
    description:
      'Suggest edits to the open project. Nothing changes until the user approves them in DeskCut (Review panel), unless they allowed applying without asking. ' +
      'Returns the proposal id, which changes were accepted, and why any were rejected, so you can fix and resend with update_proposal. ' +
      EDIT_HELP,
    inputSchema: {
      type: 'object',
      properties: {
        ...version,
        summary: { type: 'string', description: 'One line, e.g. "Tighter cut: 4 slow stretches removed".' },
        request: { type: 'string', description: 'What the user asked for, in their words.' },
        step: {
          type: 'number',
          description: 'Which board step (1 = first) these edits are for. Defaults to the step marked next.',
        },
        changes: changesSchema,
      },
      required: ['summary', 'changes'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
  },
  {
    name: 'update_proposal',
    title: 'Update a proposal',
    description:
      'Replace the changes of a proposal the user hasn\'t applied yet, e.g. after "keep the 3rd quiet part". Send the full new list. ' +
      EDIT_HELP,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Proposal id from propose_edits.' },
        summary: { type: 'string' },
        changes: changesSchema,
      },
      required: ['id', 'changes'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
  },
  {
    name: 'propose_short',
    title: 'Propose a Short (new version)',
    description:
      'Make a new version from moments of an existing one, e.g. "a 60 s Short from the best 3 moments". ' +
      'Each moment is one checkbox in Review; the moments play one after another. Applying makes the new version ' +
      '(9:16 by default, camera on top when there is a camera row); the original stays as it is. ' +
      'Find moments with get_transcript, get_audio_levels, get_scene_changes and get_frames. ' +
      'Afterwards edit the new version with propose_edits (version = its name): set_focus to aim the crop, add_text for a hook.',
    inputSchema: {
      type: 'object',
      properties: {
        step: {
          type: 'number',
          description: 'Which board step (1 = first) these edits are for. Defaults to the step marked next.',
        },

        ...version,
        summary: { type: 'string', description: 'One line, e.g. "60 s Short: 3 best moments".' },
        request: { type: 'string' },
        name: { type: 'string', description: 'Name of the new version. Default "Short".' },
        shape: { type: 'string', enum: ['9:16', '16:9', '1:1'] },
        layout: { type: 'string', enum: ['camera-top', 'no-camera', 'split'], description: 'For 9:16.' },
        moments: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            properties: {
              from: { type: 'number', description: 'Start on the timeline (s).' },
              to: { type: 'number', description: 'End on the timeline (s).' },
              title: { type: 'string', description: 'Plain words, e.g. "Clutch 1v3".' },
            },
            required: ['from', 'to'],
          },
        },
      },
      required: ['moments'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
  },
];

/** P9: recipes, named combinations of edits with blanks (see deskcut://recipes). */
export const RECIPE_TOOLS: readonly ToolDefinition[] = [
  {
    name: 'apply_recipe',
    title: 'Use a recipe',
    description:
      'Uses a recipe (built in, or one saved earlier) with values for its blanks, e.g. the horizon title: {recipe: "title-behind-horizon", args: {clip, text, at}}. ' +
      'It arrives in Review as one change, like propose_edits. Read deskcut://recipes for the list and each recipe’s params.',
    inputSchema: {
      type: 'object',
      properties: {
        step: {
          type: 'number',
          description: 'Which board step (1 = first) these edits are for. Defaults to the step marked next.',
        },

        ...version,
        recipe: { type: 'string', description: 'Recipe id from deskcut://recipes.' },
        args: {
          type: 'object',
          description:
            'A value for each param: clip = clip id, time = timeline seconds, number, text = words.',
        },
        summary: { type: 'string', description: 'One line for Review (default: the recipe name).' },
      },
      required: ['recipe'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_recipe',
    title: 'Save a recipe',
    description:
      'Saves a combination the user liked as a named recipe, so it can be used again in one step. Only when the user asks (e.g. "save that as a recipe"). ' +
      'Format: {name, description, params [{name, kind text|time|number|clip, label?, default?}], steps [edits as in propose_edits, with blanks]}. ' +
      'Blanks: {{param}}, {{at+0.8}} or {{at+length-0.5}} (time/number params plus or minus numbers or other number params), {{clip.start}} / {{clip.end}} / {{clip.length}} for clip params, {{new:name}} for a clip a step makes (give it as "id" in add_text, add_clip or duplicate_clip, then use the same blank as "clip" later). ' +
      'Saved for this project, or for all projects with scope "all". The user can rename or remove it in DeskCut (Transitions → Recipes).',
    inputSchema: {
      type: 'object',
      properties: {
        recipe: { type: 'object', description: 'The recipe.' },
        scope: { type: 'string', enum: ['project', 'all'], description: 'Default: project.' },
      },
      required: ['recipe'],
      additionalProperties: false,
    },
  },
];

/** P10: the board (edit.md): what this video is. */
export const BOARD_TOOLS: readonly ToolDefinition[] = [
  {
    name: 'get_board',
    title: 'Board (edit.md)',
    description:
      'The board: what this video is meant to be (goal, mood words, target length, story parts, moments to keep, references, look, sound, steps, notes) and what DeskCut checked it cannot do yet. ' +
      'Read it before planning edits and follow it. Also returned as markdown (edit.md).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: readOnly,
  },
  {
    name: 'set_board',
    title: 'Fill in the board',
    description:
      'Fills in or updates the board after looking at the footage and listening to the user. Saved straight away (it does not change the timeline); the user sees it in DeskCut and can change anything, and can undo your last change there. ' +
      'Send only the fields you change; a field you send replaces the old one. Fields: goal (one or two sentences), words (mood words), target {min, max} seconds, ' +
      'story [{name, sec}] (parts in order with target lengths), keep [{at, note}] (timeline seconds of moments that must stay), refs (short notes), look, sound, ' +
      'steps [{title, state next|later|review|done}] (the plan, one step per proposal), notes, ' +
      'instead {"<thing asked for that DeskCut can\'t do>": "what you will do instead"}. The list of things DeskCut can\'t do comes from DeskCut, not from you.',
    inputSchema: {
      type: 'object',
      properties: { board: { type: 'object', description: 'The fields to set.' } },
      required: ['board'],
      additionalProperties: false,
    },
  },
];

export const TOOLS: readonly ToolDefinition[] = [
  ...READ_TOOLS,
  ...BOARD_TOOLS,
  ...EDIT_TOOLS,
  ...STYLE_TOOLS,
  ...MOTION_TOOLS,
  ...RECIPE_TOOLS,
];

export const RESOURCES: readonly ResourceDefinition[] = [
  {
    uri: 'deskcut://project',
    name: 'Project',
    description: 'The open project: name, versions, files. Same as get_project.',
    mimeType: 'application/json',
  },
  {
    uri: 'deskcut://timeline',
    name: 'Timeline',
    description: 'Rows and clips of the version open in the editor. Same as get_timeline.',
    mimeType: 'application/json',
  },
  {
    uri: 'deskcut://capabilities',
    name: 'What the editor can do',
    description:
      'Shapes, layouts, clip settings and limits, so suggestions stay within what DeskCut supports.',
    mimeType: 'application/json',
  },
  {
    uri: 'deskcut://recipes',
    name: 'Recipes',
    description:
      'Named combinations of edits (built in and saved): what each does, its params, and its steps as a worked example. Use one with apply_recipe; save a new one with save_recipe.',
    mimeType: 'application/json',
  },
];

export const SERVER_INSTRUCTIONS =
  'DeskCut is a video editor. These tools read the project the user has open in DeskCut. ' +
  'Start with get_project, then get_board (what this video is meant to be) and get_timeline. Times are seconds on the timeline. ' +
  'Always plan before you edit: if the board has no steps, look at the footage, ask the user what they want, and fill in the board with set_board (goal, story, must keep, and steps: one step per set of edits). ' +
  'Then do one step at a time: propose_edits, propose_short or apply_recipe with step = its number. DeskCut marks that step "waiting for review" and refuses edits while the board has no steps. ' +
  'For "where are the slow/quiet parts" use get_audio_levels and get_scene_changes; use get_frames to look at moments; use get_transcript for what is said. ' +
  'To change the project, use propose_edits: the user reviews and applies the changes in DeskCut. ' +
  'Group edits into changes the user can accept one by one, give each a plain title, and fix rejected ones with update_proposal. ' +
  'For a Short or another cut of the same video, use propose_short (it makes a new version; the original stays). ' +
  'For effects made of several edits (a reveal, a title rising from behind the horizon, a Ken Burns zoom, a lower third), look in deskcut://recipes first and use apply_recipe; when the user likes a combination you built, offer to save it with save_recipe. ' +
  'Read get_brand_kit and follow its editing rules. If the user has no kit yet or wants one, ask a few questions about their videos and send a draft with propose_brand_kit.';
