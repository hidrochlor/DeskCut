/**
 * The tools and resources DeskCut offers to AI apps over MCP. Shared by the MCP program
 * (which lists them even while DeskCut is closed) and the app (which runs them).
 * Add new tools here; never change what an existing tool's arguments mean.
 */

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
      enum: [
        'delete_range',
        'split',
        'trim_clip',
        'move_clip',
        'delete_clip',
        'set_clip',
        'add_clip',
        'add_row',
        'set_row',
        'set_shape',
      ],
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
    clip: { type: 'string', description: 'Clip id from get_timeline.' },
    start: {
      type: 'number',
      description: 'trim_clip: new start on the timeline; move_clip / add_clip: where it starts (s).',
    },
    end: { type: 'number', description: 'trim_clip: new end on the timeline (s).' },
    row: { type: 'string', description: 'Row name or id.' },
    layout: { type: 'string', enum: ['full', 'corner', 'side_by_side'] },
    x: { type: 'number', minimum: -0.5, maximum: 1.5 },
    y: { type: 'number', minimum: -0.5, maximum: 1.5 },
    scale: { type: 'number', minimum: 0.05, maximum: 4 },
    volume: { type: 'number', minimum: 0, maximum: 2 },
    file: { type: 'string', description: 'add_clip: imported file name or id.' },
    kind: { type: 'string', enum: ['video', 'sound', 'text'] },
    name: { type: 'string' },
    hidden: { type: 'boolean' },
    shape: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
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
  'delete_range {from,to,ripple?} removes a stretch from every row and closes the gap; ' +
  'split {at,rows?}; trim_clip {clip,start?,end?}; move_clip {clip,start,row?}; delete_clip {clip}; ' +
  'set_clip {clip, layout? full|corner|side_by_side, x?, y?, scale?, volume? 0..2}; ' +
  'add_clip {file,start,row?}; add_row {kind,name?}; set_row {row,hidden}; set_shape {shape}. ' +
  'Transitions, text, captions, speed and effects are not available yet: say so instead of faking them.';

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
];

export const TOOLS: readonly ToolDefinition[] = [...READ_TOOLS, ...EDIT_TOOLS];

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
];

export const SERVER_INSTRUCTIONS =
  'DeskCut is a video editor. These tools read the project the user has open in DeskCut. ' +
  'Start with get_project, then get_timeline. Times are seconds on the timeline. ' +
  'For "where are the slow/quiet parts" use get_audio_levels and get_scene_changes; use get_frames to look at moments. ' +
  'To change the project, use propose_edits: the user reviews and applies the changes in DeskCut. ' +
  'Group edits into changes the user can accept one by one, give each a plain title, and fix rejected ones with update_proposal.';
