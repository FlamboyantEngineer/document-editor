import { EditorState, TextSelection } from 'prosemirror-state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { heldEngine } from '../../test/pages-fixtures.js';
import { edit, mount, positionOf } from '../../test/projection-fixtures.js';
import { BASE_TEMPLATE, readDocumentFile, type StoredNode } from '../model/index.js';
import { isMissing } from '../utils/value-guards.js';
import { createPagesTextEngine } from './text-engine.js';

const line = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

// A quote of forty one-line paragraphs, long enough to be split across pages.
function quoteState(): EditorState {
  const quote: StoredNode = {
    type: 'blockquote',
    content: Array.from({ length: 40 }, (_, index) => line(`Quoted ${String(index)}`)),
  };
  const { doc } = readDocumentFile(
    { formatVersion: 1, sections: [{ content: [line('Before'), quote, line('After')] }] },
    documentSchema,
  );
  return EditorState.create({ doc });
}

// Paragraphs of one line each, as many as `count`.
function linesState(count: number): EditorState {
  const { doc } = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          content: Array.from({ length: count }, (_, index) =>
            line(`Line ${String(index)} of text that stays on one line`),
          ),
        },
      ],
    },
    documentSchema,
  );
  return EditorState.create({ doc });
}

// A table of sixty one-line rows of two cells, long enough to be split across pages.
function tableState(): EditorState {
  const cellOf = (value: string): StoredNode => ({ type: 'tableCell', content: [line(value)] });
  const table: StoredNode = {
    type: 'table',
    content: Array.from({ length: 60 }, (_, index) => ({
      type: 'tableRow',
      content: [cellOf(`Row ${String(index)}`), cellOf('Value')],
    })),
  };
  const { doc } = readDocumentFile(
    { formatVersion: 1, sections: [{ content: [line('Before'), table, line('After')] }] },
    documentSchema,
  );
  return EditorState.create({ doc });
}

describe('typing in a block split across pages', () => {
  beforeEach(() => {
    installFakeCanvas();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('DOCE-PAGINATION-5.17 compares a split block whole with its whole height at the latest layout, and lays it out once', async () => {
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const { projection, drain } = mount({
      textEngine: heldEngine(engine),
      state: quoteState(),
      pageHeight: 300,
      settle: 150,
    });
    drain();
    let split = false;
    projection.view.state.doc.descendants((node) => {
      split ||= node.type.name === 'blockquote' && !isMissing(node.attrs.splitPartIndex);
      return !split;
    });
    expect(split).toBe(true);
    const layouts = projection.stats().layouts;
    const laid = engine.stats().laid;
    // A letter typed on the quote's second page leaves the quote at its height: no part of it is
    // laid out before the writer pauses.
    edit(projection, (state) => {
      const at = positionOf(state.doc, 'Quoted 30') + 'Quoted 30'.length;
      return state.tr.setSelection(TextSelection.create(state.doc, at)).insertText('x', at);
    });
    drain();
    expect(projection.stats().layouts).toBe(layouts);
    // The pause lays the split quote out again, with the quote the probe laid out: once in all.
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
    drain();
    expect(projection.stats().layouts).toBe(layouts + 1);
    expect(engine.stats().laid - laid).toBe(1);
    engine.destroy();
  });

  it('DOCE-PAGINATION-5.17 finds a continued table part’s block by the place typed in it', () => {
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const { projection, drain } = mount({
      textEngine: heldEngine(engine),
      state: tableState(),
      pageHeight: 300,
      settle: 150,
    });
    drain();
    const layouts = projection.stats().layouts;
    // A letter typed in a row of the table's third part: the table keeps its height, so the
    // pages are not laid out on the next frame.
    edit(projection, (state) => {
      const at = positionOf(state.doc, 'Row 45') + 'Row 45'.length;
      return state.tr.setSelection(TextSelection.create(state.doc, at)).insertText('x', at);
    });
    drain();
    expect(projection.stats().layouts).toBe(layouts);
    engine.destroy();
  });

  it('DOCE-PAGINATION-5.17 measures each typed block once on a frame, however many keystrokes reached it', async () => {
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const { projection, drain } = mount({
      textEngine: heldEngine(engine),
      state: linesState(40),
      pageHeight: 900,
      settle: 5,
    });
    drain();
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    drain();
    const layouts = projection.stats().layouts;
    const measured = vi.spyOn(engine, 'measureBlock');
    // A writer correcting a text: one letter replaced by another of the same line count in twenty
    // paragraphs in turn, pausing every 50 keystrokes, so no layout runs and nothing is forgotten.
    const keystroke = (index: number) => {
      edit(projection, (state) => {
        const at = positionOf(state.doc, ` ${String(10 + (index % 20))} of text`) - 1;
        const letter = index % 2 ? 'i' : 'l';
        return state.tr
          .setSelection(TextSelection.create(state.doc, at))
          .insertText(letter, at, at + 1);
      });
    };
    for (let index = 0; index < 299; index += 1) {
      keystroke(index);
      drain();
      if (index % 50 === 49) {
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
        drain();
      }
    }
    expect(projection.stats().layouts).toBe(layouts);
    measured.mockClear();
    keystroke(299);
    drain();
    // The 300th keystroke's frame measures the twenty paragraphs typed in, once each.
    expect(measured.mock.calls.length).toBeGreaterThan(0);
    expect(measured.mock.calls.length).toBeLessThanOrEqual(20);
    projection.destroy();
    engine.destroy();
  });
});
