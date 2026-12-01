// The version cases lab's pairs that check how changes are drawn: blocks and objects of every kind
// that can change, deleted, new or edited, in the place they changed.

import type { DocumentFile, StoredNode } from '../../src/model/index.js';
import { text } from './lab-document.js';
import type { VersionCase } from './version-cases.js';

const p = (id: string, value: string | StoredNode[]): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: typeof value === 'string' ? [text(value)] : value,
});
const scope: StoredNode = {
  type: 'heading',
  attrs: { id: 'b0000001', level: 1 },
  content: [text('Scope')],
};
const last = p('b00000ff', 'The last paragraph stays as it is.');
const file = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content: [scope, ...content, last] }],
});
const code = (id: string, value: string): StoredNode => ({
  type: 'codeBlock',
  attrs: { id },
  content: [text(value)],
});
const equation = (id: string, source: string): StoredNode => ({
  type: 'mathBlock',
  attrs: { id, source },
});

/** The cases by name, in the order the lab lists them. */
export const VERSION_DRAWING_CASES: Readonly<Record<string, VersionCase>> = {
  // A code block deleted between a code block and an equation that both changed.
  code: {
    older: file(
      code('b0000002', 'const limit = 25;\nreport(limit);'),
      code('b0000003', 'deleted();'),
      equation('b0000004', 'a^2 + b^2 = c^2'),
      p('b0000005', 'After the code.'),
    ),
    newer: file(
      code('b0000002', 'const limit = 30;\nreport(limit);'),
      equation('b0000004', 'a^2 + b^2 = d^2'),
      p('b0000005', 'After the code was edited.'),
    ),
  },
};
