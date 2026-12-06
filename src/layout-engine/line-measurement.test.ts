import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { lineTableMeasurement } from './line-measurement.js';
import type { LineTable, TextLine } from './line-table.js';

// A code block of `count` lines, each "line N" and a newline, the last one included.
function codeBlock(count: number): ProseMirrorNode {
  const text = Array.from({ length: count }, (_, index) => `line ${String(index)}\n`).join('');
  const type = documentSchema.nodes.code_block;
  if (!type) throw new Error('code_block');
  return type.create(null, documentSchema.text(text));
}

// The engine's lines of that code: one per source line, then the caret line after the last newline.
function codeTable(node: ProseMirrorNode): LineTable {
  const lines: TextLine[] = [];
  let from = 0;
  for (const part of node.textContent.split('\n')) {
    const to = from + part.length;
    lines.push({ from, to, width: 0, left: 0, top: lines.length * 20, height: 20, end: 'break' });
    from = to + 1;
  }
  return { width: 200, overhead: 0, height: lines.length * 20, lines };
}

describe('a code block laid out as lines', () => {
  it('DOCE-PAGINATION-3.3 reads only the character before a fragment end, never the whole text', () => {
    const node = codeBlock(400);
    const table = codeTable(node);
    const text = vi.spyOn(node, 'textContent', 'get');
    const measurement = lineTableMeasurement(table, 0, node);
    // The first two lines with their newline reserve the caret line of the third.
    const end = 'line 0\nline 1\n'.length;
    expect(measurement.measure(0, end)).toEqual({ height: 60, lines: 3 });
    // A fragment that ends inside a line reserves nothing more.
    expect(measurement.measure(0, end - 1)).toEqual({ height: 40, lines: 2 });
    // The whole code, ending with its newline, reaches the caret line after it.
    const size = node.content.size;
    expect(measurement.measure(0, size)).toEqual({ height: 401 * 20, lines: 401 });
    expect(text).not.toHaveBeenCalled();
  });
});
