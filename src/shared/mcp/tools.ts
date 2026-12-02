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

export const TOOLS: readonly ToolDefinition[] = [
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
  'Editing through the AI arrives in a later version: for now, describe what to change and the user does it in DeskCut.';
