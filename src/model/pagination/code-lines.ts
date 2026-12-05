import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { isNumber } from '../../utils/value-guards.js';

/** Which code the layout engine measures with a line-number gutter. */
export type CodeLineNumbers = boolean | 'linked';

const linked = (node: ProseMirrorNode) => node.type.name === 'linked_code_block';

/** The number of a code block's or linked excerpt's first line. */
export function firstCodeLine(node: ProseMirrorNode): number {
  const value = Number(linked(node) ? node.attrs.startLine : node.attrs.codeLineStart);
  return Number.isInteger(value) && value > 0 ? value : 1;
}

/** Whether a fragment's first line continues the code on an earlier page. */
export const continuesCodeLine = (node: ProseMirrorNode): boolean =>
  node.attrs.codeLineContinued === true;

/** The text a gutter numbers. A linked excerpt's terminal line feed starts no line. */
export const gutterText = (node: ProseMirrorNode): string =>
  linked(node) ? String(node.attrs.code ?? '').replace(/\n$/u, '') : node.textContent;

const digitsOf = new WeakMap<ProseMirrorNode, number>();

function lineCount(text: string): number {
  let rows = 1;
  for (let pos = text.indexOf('\n'); pos >= 0; pos = text.indexOf('\n', pos + 1)) rows += 1;
  return rows;
}

/** The digits a gutter fits, at least three. Each split part keeps the whole block's width. */
export function gutterDigits(node: ProseMirrorNode, rows?: number): number {
  const projected: unknown = node.attrs.codeGutterDigits;
  if (isNumber(projected) && Number.isInteger(projected) && projected >= 3) return projected;
  const known = digitsOf.get(node);
  if (known !== undefined) return known;
  const last = firstCodeLine(node) + (rows ?? lineCount(gutterText(node))) - 1;
  const digits = Math.max(3, String(last).length);
  digitsOf.set(node, digits);
  return digits;
}
