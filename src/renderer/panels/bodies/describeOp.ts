import { formatTime } from '@shared/project/resolution';
import type { EditOp } from '@shared/types/proposals';

const clip = (text: string, max = 36): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const pct = (n: number): string => `${Math.round(n * 100)}%`;

/** One plain-words line for a single step of an AI edit, e.g. "Cut 0:12–0:18". */
export function describeOp(op: EditOp): string {
  switch (op.op) {
    case 'delete_range':
      return `Cut ${formatTime(op.from)}–${formatTime(op.to)}${op.ripple === false ? ' (leave a gap)' : ''}`;
    case 'split':
      return `Split at ${formatTime(op.at)}`;
    case 'trim_clip': {
      const parts = [
        op.start !== undefined ? `start ${formatTime(op.start)}` : null,
        op.end !== undefined ? `end ${formatTime(op.end)}` : null,
      ].filter(Boolean);
      return parts.length > 0 ? `Trim clip: ${parts.join(', ')}` : 'Trim clip';
    }
    case 'move_clip':
      return `Move clip to ${formatTime(op.start)}`;
    case 'delete_clip':
      return 'Remove clip';
    case 'set_clip': {
      const parts = [
        op.layout ? `layout ${op.layout.replace(/_/g, ' ')}` : null,
        op.scale !== undefined ? `size ${pct(op.scale)}` : null,
        op.x !== undefined || op.y !== undefined ? 'position' : null,
        op.volume !== undefined ? `volume ${pct(op.volume)}` : null,
      ].filter(Boolean);
      return parts.length > 0 ? `Clip: ${parts.join(', ')}` : 'Change clip';
    }
    case 'add_clip':
      return `Add clip at ${formatTime(op.start)}`;
    case 'add_row':
      return `Add ${op.kind} row${op.name ? ` “${clip(op.name, 24)}”` : ''}`;
    case 'set_row':
      return op.hidden ? 'Hide row' : 'Show row';
    case 'set_shape':
      return `Change shape to ${op.shape}`;
    case 'add_text':
      return `Add ${op.kind ?? 'text'} “${clip(op.text)}” at ${formatTime(op.start)}`;
    case 'set_text':
      return op.text !== undefined
        ? `Change text to “${clip(op.text)}”`
        : `Make text a ${op.kind ?? 'title'}`;
    case 'keep':
      return `Keep ${formatTime(op.from)}–${formatTime(op.to)}`;
    case 'set_layout':
      return `Layout: ${op.layout.replace(/-/g, ' ')}`;
    case 'set_focus':
      return op.keys && op.keys.length > 0 ? 'Make the crop follow the action' : 'Move crop focus';
    case 'add_transition':
      return `Transition${op.motion ? ` “${clip(op.motion.name, 24)}”` : op.type ? ` · ${op.type}` : ''} at ${formatTime(op.at)}`;
    case 'set_sound': {
      const parts = [
        op.volume !== undefined ? `volume ${pct(op.volume)}` : null,
        op.fadeIn ? `fade in ${op.fadeIn}s` : null,
        op.fadeOut ? `fade out ${op.fadeOut}s` : null,
        op.duck ? 'lower under speech' : null,
        op.denoise ? 'clean up noise' : null,
      ].filter(Boolean);
      return parts.length > 0 ? `Sound: ${parts.join(', ')}` : 'Change sound';
    }
    case 'set_look':
      return op.crop && !op.look ? 'Crop edges' : 'Change look';
    case 'duplicate_clip':
      return 'Copy a clip to a new row';
    case 'set_mask':
      return op.mask
        ? `Mask: ${op.mask.kind === 'edge' ? 'edge' : 'box'}${op.mask.frames?.length ? ', animated' : ''}`
        : 'Remove mask';
    case 'set_keyframes':
      return op.frames.length === 0
        ? 'Remove keyframes'
        : `Keyframes: ${op.frames.length} pose${op.frames.length === 1 ? '' : 's'}`;
    case 'set_captions':
      return `Captions: ${op.phrases.length} phrase${op.phrases.length === 1 ? '' : 's'}`;
  }
}
