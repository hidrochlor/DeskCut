/**
 * Every edit DeskCut reads from an AI. One list, shared by the MCP program (tool schema)
 * and the edit checker. Add new ops at the end; never rename one.
 */
export const SUPPORTED_OPS = [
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
  'add_text',
  'set_text',
  'add_captions',
  'set_layout',
  'set_focus',
  'add_transition',
  'set_sound',
  'set_look',
  'set_keyframes',
  'set_mask',
  'duplicate_clip',
] as const;

export type SupportedOp = (typeof SUPPORTED_OPS)[number];
