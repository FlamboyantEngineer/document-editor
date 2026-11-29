// A code block's gutter of line numbers, which takes the code's width in from its left, as the
// reference stylesheet draws it (DOCE-PAGINATION-9.6).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type CodeLineNumbers, gutterDigits } from '../model/pagination/code-lines.js';
import { sourceCode } from './blocks/linked-code.js';
import { downToUnit } from './layout-units.js';
import type { textWidth } from './metrics.js';

/** The room beside the code gutter's digits (`document.css`). */
const GUTTER_ROOM = 6 + 8;

/**
 * The width a code block's gutter of line numbers takes from its text: as many widths of the code
 * font's zero as its highest number has digits, at least three, and 14px more, truncated to the
 * layout unit as Chromium's padding is.
 */
export function codeGutterWidth(
  node: ProseMirrorNode,
  font: string,
  {
    codeLineNumbers: mode,
    width,
  }: { codeLineNumbers: CodeLineNumbers | undefined; width: typeof textWidth },
): number {
  if (!mode || node.type.name !== 'code_block') return 0;
  const source = sourceCode(node);
  if (mode === 'linked' && source === node) return 0;
  const digits = gutterDigits(source);
  return downToUnit(digits * width('0', font) + GUTTER_ROOM);
}
