import type { Node } from 'prosemirror-model';
import { type Command, EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createCommentAnchors, getCommentAnchors } from './comment-anchors.js';
import {
  canStartComment,
  commentDraft,
  createCommentDraft,
  formatDraftQuote,
  startCommentDraft,
} from './comment-draft.js';
import { describeCommentTarget, resolveCommentTarget } from './comment-targets.js';
import { addCommentAnchor } from './comments.js';

const IMAGE = 'data:image/svg+xml,x';
const DOC = readDocumentFile(
  {
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'aaaa0001' },
            content: [
              { type: 'text', text: 'The pressure ' },
              { type: 'math', attrs: { source: 'p_i^2' } },
              { type: 'text', text: ' rises ' },
              { type: 'image', attrs: { src: IMAGE, alt: 'valve', width: 16, height: 16 } },
              { type: 'text', text: ' as ' },
              { type: 'mention', attrs: { person: 'grace', label: 'Grace Hopper' } },
              { type: 'text', text: ' noted.' },
            ],
          },
          { type: 'paragraph', attrs: { id: 'aaaa0002' }, content: [] },
          {
            type: 'paragraph',
            attrs: { id: 'aaaa0003' },
            content: [{ type: 'image', attrs: { src: IMAGE, alt: '', width: 16, height: 16 } }],
          },
        ] as StoredNode[],
      },
    ],
  },
  documentSchema,
).doc;

// Where the first node of a type starts.
function nodeAt(doc: Node, name: string, nth = 0): number {
  let found = -1;
  let seen = 0;
  doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === name && seen++ === nth) found = pos;
    return found < 0;
  });
  return found;
}

const plugins = () => [createCommentAnchors(), createCommentDraft()];

function stateOn(name: string, selection: 'node' | 'text', nth = 0): EditorState {
  const at = nodeAt(DOC, name, nth);
  const size = DOC.nodeAt(at)?.nodeSize ?? 1;
  return EditorState.create({
    doc: DOC,
    selection:
      selection === 'node'
        ? NodeSelection.create(DOC, at)
        : TextSelection.create(DOC, at, at + size),
    plugins: plugins(),
  });
}

function run(state: EditorState, command: Command): EditorState | null {
  let next: EditorState | null = null;
  return command(state, (tr) => (next = state.apply(tr))) ? next : null;
}

const quoteOf = (state: EditorState) => {
  const started = run(state, startCommentDraft('d1'));
  const draft = started && commentDraft(started);
  return started && draft ? formatDraftQuote(started.doc, draft) : null;
};

describe('comments on an object alone', () => {
  it.each([
    ['math_inline', 'p_i^2'],
    ['image', 'valve'],
    ['mention', '@Grace Hopper'],
  ])(
    'DOCE-COMMENTS-2.47 starts a comment on %s selected alone, quoting its label',
    (name, quote) => {
      for (const selection of ['node', 'text'] as const) {
        const state = stateOn(name, selection);
        expect(canStartComment(state)).toBe(true);
        expect(quoteOf(state)).toBe(quote);
        const anchored = run(state, addCommentAnchor('t1'));
        const anchor = anchored && getCommentAnchors(anchored)[0];
        expect(anchor).toMatchObject({ thread: 't1', from: state.selection.from });
        // Its target finds it again at its offsets.
        const target = anchored && describeCommentTarget(anchored, 't1');
        expect(target && resolveCommentTarget(DOC, target)).toEqual({
          ranges: [{ from: state.selection.from, to: state.selection.to }],
          exact: true,
        });
      }
    },
  );

  it('DOCE-COMMENTS-2.47 quotes an object by the kind the labels give it', () => {
    const state = stateOn('image', 'node');
    const started = run(state, startCommentDraft('d1'));
    const draft = started && commentDraft(started);
    const named = draft && formatDraftQuote(DOC, draft, ({ kind, label }) => `${kind}: ${label}`);
    expect(named).toBe('picture: valve');
  });

  it('DOCE-COMMENTS-2.47 starts on the caret’s paragraph holding an object alone, never in an empty one', () => {
    const at = (pos: number) =>
      EditorState.create({
        doc: DOC,
        selection: TextSelection.create(DOC, pos),
        plugins: plugins(),
      });
    const empty = nodeAt(DOC, 'paragraph', 1) + 1;
    expect(canStartComment(at(empty))).toBe(false);
    const picture = nodeAt(DOC, 'image', 1);
    expect(canStartComment(at(picture))).toBe(true);
  });

  it('DOCE-COMMENTS-1.10 counts an equation’s positions in a target’s offsets', () => {
    const from = nodeAt(DOC, 'image');
    const state = EditorState.create({
      doc: DOC,
      selection: TextSelection.create(DOC, from - 6, from - 1),
      plugins: plugins(),
    });
    const anchored = run(state, addCommentAnchor('t1'));
    const target = anchored && describeCommentTarget(anchored, 't1');
    expect(target?.ranges[0]?.text).toBe('rises');
    expect(target && resolveCommentTarget(DOC, target)?.exact).toBe(true);
  });
});
