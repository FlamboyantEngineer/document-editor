import type { Attrs } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import {
  applyEdits,
  type AutomationEdit,
  type AutomationOptions,
  getAutomationActor,
} from './automation.js';
import { describeBlocks } from './automation-read.js';
import { listCommentAnchors } from './comments.js';
import { createEditLock } from './edit-lock.js';
import { listSuggestions } from './suggestion-decisions.js';

const paragraph = (id: string, value: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text: value }],
});

const AGENT: AutomationOptions = {
  actor: { id: 'agent-1', kind: 'agent', session: 's1' },
  mode: 'direct',
};

function stateOf(...content: StoredNode[]) {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  return EditorState.create({ doc });
}

const textOf = (state: EditorState) => state.doc.textBetween(0, state.doc.content.size, '|');

// Each run of text with the actors its contributor marks name.
function writers(state: EditorState): string[] {
  const runs: string[] = [];
  state.doc.descendants((node) => {
    if (!node.isText) return;
    const actors = node.marks
      .filter((mark) => mark.type.name === 'contributor')
      .map((mark) => String(mark.attrs.dataAuthor));
    runs.push(`${node.text ?? ''}:${actors.join('+')}`);
  });
  return runs;
}

function apply(
  state: EditorState,
  ...args: Parameters<typeof applyEdits> extends [unknown, ...infer R] ? R : never
) {
  const result = applyEdits(state, ...args);
  if (!result.ok) throw new Error(result.error.message);
  return { state: state.apply(result.value.tr), result };
}

const insert = (from: number, text: string) =>
  [{ op: 'insertText', at: { elementId: 'a1a1a1a1', from }, text }] as const;

const marked = (type: string, attrs: NonNullable<StoredNode['attrs']>): StoredNode => ({
  type: 'paragraph',
  attrs: { id: 'c3c3c3c3' },
  content: [{ type: 'text', text: 'Forged', marks: [{ type, attrs }] }],
});

describe('automation', () => {
  it('DOCE-AUTOMATION-1.1 reads each element once, with its text', () => {
    const state = stateOf(paragraph('a1a1a1a1', 'First block'), paragraph('b2b2b2b2', 'Second'));
    expect(describeBlocks(state.doc)).toEqual([
      {
        elementId: 'a1a1a1a1',
        type: 'paragraph',
        text: 'First block',
        length: 11,
        parentId: null,
        section: 0,
        number: '',
      },
      {
        elementId: 'b2b2b2b2',
        type: 'paragraph',
        text: 'Second',
        length: 6,
        parentId: null,
        section: 0,
        number: '',
      },
    ]);
  });

  it('DOCE-AUTOMATION-1.2 inserts, replaces and deletes text by element and offset as one change', () => {
    const state = stateOf(paragraph('a1a1a1a1', 'The log keeps a report.'));
    const { state: next, result } = apply(
      state,
      [
        {
          op: 'replaceText',
          at: { elementId: 'a1a1a1a1', from: 16, to: 22, expect: 'report' },
          text: 'record',
        },
        { op: 'insertText', at: { elementId: 'a1a1a1a1', from: 4 }, text: 'fault ' },
        { op: 'deleteText', at: { elementId: 'a1a1a1a1', from: 0, to: 4 } },
      ],
      AGENT,
    );
    expect(textOf(next)).toBe('fault log keeps a record.');
    if (result.ok) expect(getAutomationActor(result.value.tr)?.id).toBe('agent-1');
    // The agent's text records who wrote it.
    const written: string[] = [];
    next.doc.descendants((node) => {
      if (node.isText && node.marks.some((mark) => mark.attrs.dataAuthor === 'agent-1')) {
        written.push(node.text ?? '');
      }
    });
    expect(written).toEqual(['fault ', 'record']);
  });

  it.each([0.5, Number.NaN, Infinity])(
    'DOCE-AUTOMATION-1.3 refuses a non-integer text offset (%s)',
    (from) => {
      const state = stateOf(paragraph('a1a1a1a1', 'Hello'));
      const result = applyEdits(
        state,
        [{ op: 'insertText', at: { elementId: 'a1a1a1a1', from }, text: 'x' }],
        AGENT,
      );
      expect(result).toMatchObject({ ok: false, error: { kind: 'invalid' } });
    },
  );

  it('DOCE-AUTOMATION-1.2 gives text written inside an actor’s text that actor’s mark alone', () => {
    const first = apply(stateOf(paragraph('a1a1a1a1', 'The log.')), insert(4, 'fault '), AGENT);
    const other: AutomationOptions = { actor: { id: 'agent-2', kind: 'agent' }, mode: 'direct' };
    const second = apply(first.state, insert(6, 'XX'), other);
    const third = apply(second.state, insert(5, 'YY'), AGENT);
    expect(writers(third.state)).toEqual([
      'The :',
      'fYYa:agent-1',
      'XX:agent-2',
      'ult :agent-1',
      'log.:',
    ]);
    // The contributor mark excludes itself: a document holding two on one text is not valid.
    expect(() => {
      third.state.doc.check();
    }).not.toThrow();
  });

  it('DOCE-AUTOMATION-1.3 refuses a batch whole when an element is gone or its text changed', () => {
    const state = stateOf(paragraph('a1a1a1a1', 'Keep this.'));
    const stale = applyEdits(
      state,
      [
        { op: 'insertText', at: { elementId: 'a1a1a1a1' }, text: '!' },
        {
          op: 'replaceText',
          at: { elementId: 'a1a1a1a1', from: 0, to: 4, expect: 'Drop' },
          text: 'x',
        },
      ],
      AGENT,
    );
    expect(stale).toMatchObject({ ok: false, error: { kind: 'stale', index: 1 } });
    const gone = applyEdits(state, [{ op: 'deleteBlock', elementId: 'ffffffff' }], AGENT);
    expect(gone).toMatchObject({ ok: false, error: { kind: 'not-found', index: 0 } });
    const outside = applyEdits(
      state,
      [{ op: 'deleteText', at: { elementId: 'a1a1a1a1', from: 3, to: 99 } }],
      AGENT,
    );
    expect(outside).toMatchObject({ ok: false, error: { kind: 'invalid' } });
  });

  it('DOCE-AUTOMATION-1.4 inserts, replaces and deletes blocks, attributed to the actor', () => {
    const state = stateOf(paragraph('a1a1a1a1', 'One'), paragraph('b2b2b2b2', 'Two'));
    const { state: next } = apply(
      state,
      [
        { op: 'insertBlocks', after: 'a1a1a1a1', content: [paragraph('c3c3c3c3', 'Added')] },
        { op: 'replaceBlock', elementId: 'b2b2b2b2', content: [paragraph('d4d4d4d4', 'Swapped')] },
        { op: 'deleteBlock', elementId: 'a1a1a1a1' },
        { op: 'setAttrs', elementId: 'c3c3c3c3', attrs: { paragraphLevel: 2 } },
      ],
      AGENT,
    );
    expect(describeBlocks(next.doc).map((block) => block.text)).toEqual(['Added', 'Swapped']);
    let added = null as Attrs | null;
    next.doc.descendants((node) => {
      if (node.attrs.dataId === 'c3c3c3c3') added = node.attrs;
    });
    expect(added).toMatchObject({ dataAuthor: 'agent-1', dataAiSession: 's1', paragraphLevel: 2 });
  });

  it('DOCE-AUTOMATION-1.4 attributes the blocks inside an added block to the actor too', () => {
    const quote: StoredNode = {
      type: 'blockquote',
      attrs: { id: 'c3c3c3c3', author: 'someone-else' },
      content: [
        { ...paragraph('d4d4d4d4', 'Quoted'), attrs: { id: 'd4d4d4d4', author: 'someone-else' } },
      ],
    };
    const state = stateOf(paragraph('a1a1a1a1', 'One'));
    const { state: next } = apply(
      state,
      [{ op: 'insertBlocks', after: 'a1a1a1a1', content: [quote] }],
      AGENT,
    );
    const authors: unknown[] = [];
    next.doc.descendants((node) => {
      if (node.attrs.dataId === 'c3c3c3c3' || node.attrs.dataId === 'd4d4d4d4')
        authors.push(node.attrs.dataAuthor);
    });
    expect(authors).toEqual(['agent-1', 'agent-1']);
  });

  it('DOCE-AUTOMATION-1.4 refuses blocks that carry suggestions or comments, and writes text as the actor’s', () => {
    const state = stateOf(paragraph('a1a1a1a1', 'One'));
    const run = (content: StoredNode, mode: AutomationOptions['mode'] = 'direct') =>
      applyEdits(state, [{ op: 'insertBlocks', after: 'a1a1a1a1', content: [content] }], {
        ...AGENT,
        mode,
      });
    const others = { id: 's9', author: 'someone-else' };
    for (const mode of ['direct', 'suggest'] as const) {
      expect(run(marked('insertion', others), mode)).toMatchObject({
        ok: false,
        error: { kind: 'invalid', index: 0 },
      });
      expect(run(marked('deletion', others), mode).ok).toBe(false);
      expect(run(marked('comment', { thread: 't1' }), mode).ok).toBe(false);
    }
    const whole: StoredNode = {
      ...paragraph('c3c3c3c3', 'Whole'),
      attrs: { id: 'c3c3c3c3', suggestionKind: 'insertion', suggestionId: 's9' },
    };
    expect(run(whole).ok).toBe(false);
    // Text another writer is said to have written is the actor's.
    const credited = run(marked('contributor', { author: 'someone-else' }));
    expect(credited.ok).toBe(true);
    const next = credited.ok ? state.apply(credited.value.tr) : state;
    expect(writers(next)).toEqual(['One:', 'Forged:agent-1']);
  });

  it('DOCE-AUTOMATION-1.4 refuses attributes that say which element it is, or that its type lacks', () => {
    const state = stateOf(paragraph('a1a1a1a1', 'Keep this.'));
    const refused = (attrs: Attrs) => {
      const result = applyEdits(state, [{ op: 'setAttrs', elementId: 'a1a1a1a1', attrs }], AGENT);
      return result.ok ? null : result.error;
    };
    expect(refused({ dataId: 'ffffffff' })).toMatchObject({ kind: 'invalid', index: 0 });
    expect(refused({ paragraphLevel: 2, dataAuthor: 'someone' })?.kind).toBe('invalid');
    expect(refused({ noSuchAttribute: 1 })?.message).toContain('noSuchAttribute');
    expect(refused({ paragraphLevel: 2 })).toBeNull();
  });

  it('DOCE-AUTOMATION-1.4 DOCE-SCHEMA-3.14 refuses a figure left without its size, in either mode', () => {
    const figure: StoredNode = {
      type: 'figure',
      attrs: { id: 'f0000001', src: 'a.png', width: 40, height: 30 },
      content: [{ type: 'caption' }],
    };
    const state = stateOf(paragraph('a1a1a1a1', 'Intro'), figure);
    const refused = (attrs: Attrs, mode: 'direct' | 'suggest' = 'direct') => {
      const edit: AutomationEdit = { op: 'setAttrs', elementId: 'f0000001', attrs };
      const result = applyEdits(state, [edit], { ...AGENT, mode });
      return result.ok ? null : result.error;
    };
    for (const attrs of [{ width: null }, { height: 0 }, { width: -4 }, { width: undefined }]) {
      expect(refused(attrs)).toMatchObject({ kind: 'invalid', index: 0 });
      expect(refused(attrs, 'suggest')?.kind).toBe('invalid');
    }
    expect(refused({ width: null })?.message).toBe(
      'width cannot be set: it must be a positive number of pixels',
    );
    expect(refused({ width: undefined })?.message).toBe('width cannot be set: it is required');
    expect(refused({ width: 80, height: 60 })).toBeNull();
    // Stored blocks without a size are refused as content the schema cannot read.
    const unsized = { ...figure, attrs: { id: 'f0000002', src: 'a.png' } };
    const inserted = applyEdits(
      state,
      [{ op: 'insertBlocks', after: 'a1a1a1a1', content: [unsized] }],
      AGENT,
    );
    expect(inserted.ok ? null : inserted.error).toMatchObject({
      kind: 'invalid',
      message: 'content[0]: figure has no width or height',
    });
  });

  it('DOCE-AUTOMATION-1.5 records the changes as suggestions by the actor', () => {
    const state = stateOf(paragraph('a1a1a1a1', 'The log keeps a report.'));
    const { state: next } = apply(
      state,
      [{ op: 'replaceText', at: { elementId: 'a1a1a1a1', from: 16, to: 22 }, text: 'record' }],
      { ...AGENT, mode: 'suggest', newId: () => 'e5e5e5e5' },
    );
    expect(textOf(next)).toBe('The log keeps a reportrecord.');
    const suggestions = listSuggestions(next.doc);
    expect(suggestions.map((each) => each.author)).toEqual(['agent-1']);
  });

  it('DOCE-AUTOMATION-1.6 anchors comment threads for the host to store', () => {
    const state = stateOf(paragraph('a1a1a1a1', 'Check this limit.'));
    const { state: next, result } = apply(
      state,
      [{ op: 'comment', at: { elementId: 'a1a1a1a1', from: 11, to: 16 }, text: 'Too low?' }],
      { ...AGENT, newId: () => 'f6f6f6f6' },
    );
    expect(result.ok && result.value.threads).toEqual([
      { id: 'f6f6f6f6', quote: 'limit', text: 'Too low?', actor: AGENT.actor },
    ]);
    expect(listCommentAnchors(next.doc).map((anchor) => anchor.text)).toEqual(['limit']);
  });

  it('DOCE-AUTOMATION-1.6 anchors one thread on several ranges, overlapping another, and refuses one that does not resolve', () => {
    const state = stateOf(
      paragraph('a1a1a1a1', 'Check this limit.'),
      paragraph('b2b2b2b2', 'And this one.'),
    );
    let ids = 0;
    const newId = () => `f${String((ids += 1))}f5f5f5`.slice(0, 8);
    const { state: next, result } = apply(
      state,
      [
        { op: 'comment', at: { elementId: 'a1a1a1a1', from: 6, to: 16 }, text: 'First' },
        {
          op: 'comment',
          at: [
            { elementId: 'a1a1a1a1', from: 11, to: 16 },
            { elementId: 'b2b2b2b2', from: 4, to: 8 },
          ],
          text: 'Both?',
        },
      ],
      { ...AGENT, newId },
    );
    if (!result.ok) throw new Error('The batch should apply.');
    const [, both] = result.value.threads;
    expect(both).toMatchObject({ quote: 'limit this', text: 'Both?' });
    expect(
      listCommentAnchors(next.doc)
        .filter((anchor) => anchor.thread === both?.id)
        .map((anchor) => anchor.text),
    ).toEqual(['limit this']);
    const refused = applyEdits(
      state,
      [
        {
          op: 'comment',
          at: [
            { elementId: 'a1a1a1a1', from: 11, to: 16 },
            { elementId: 'gone0000', from: 0, to: 2 },
          ],
          text: 'Lost',
        },
      ],
      AGENT,
    );
    expect(refused).toMatchObject({ ok: false, error: { kind: 'not-found', index: 0 } });
  });

  it('DOCE-AUTOMATION-1.7 refuses an edit at a locked position', () => {
    const doc = stateOf(paragraph('a1a1a1a1', 'Locked text')).doc;
    const state = EditorState.create({
      doc,
      plugins: [createEditLock({ isLocked: () => true })],
    });
    const result = applyEdits(
      state,
      [{ op: 'insertText', at: { elementId: 'a1a1a1a1' }, text: '!' }],
      AGENT,
    );
    expect(result).toMatchObject({ ok: false, error: { kind: 'locked' } });
  });

  it('DOCE-AUTOMATION-1.7 refuses a block change that reaches a locked block inside it, as the lock would', () => {
    const quote: StoredNode = {
      type: 'blockquote',
      attrs: { id: 'c3c3c3c3' },
      content: [
        paragraph('d4d4d4d4', 'First'),
        paragraph('e5e5e5e5', 'Locked middle'),
        paragraph('f6f6f6f6', 'Last'),
      ],
    };
    const doc = stateOf(paragraph('a1a1a1a1', 'Intro'), quote).doc;
    const isLocked = (at: typeof doc, pos: number) =>
      at.resolve(pos).parent.textContent === 'Locked middle';
    const state = EditorState.create({ doc, plugins: [createEditLock({ isLocked })] });
    const result = applyEdits(state, [{ op: 'deleteBlock', elementId: 'c3c3c3c3' }], AGENT);
    expect(result).toMatchObject({ ok: false, error: { kind: 'locked', index: 0 } });
    // Next to a locked block, but not in it: the lock lets the insert through, and so does the batch.
    const beside = applyEdits(
      state,
      [{ op: 'insertBlocks', after: 'e5e5e5e5', content: [paragraph('b2b2b2b2', 'New')] }],
      AGENT,
    );
    expect(beside.ok).toBe(true);
    expect(beside.ok && state.apply(beside.value.tr).doc.textContent).toContain('New');
  });

  it('DOCE-AUTOMATION-1.7 refuses an edit inside an embed or a script’s output, not one of the whole block', () => {
    const embed: StoredNode = {
      type: 'embed',
      attrs: { id: 'e0000001', kind: 'data-set', source: 'set-7', snapshot: 'r1', label: 'Set 7' },
      content: [paragraph('c3c3c3c3', 'Total 42')],
    };
    const script: StoredNode = {
      type: 'script',
      attrs: { id: 'f0000001', source: 'one' },
      content: [paragraph('d4d4d4d4', 'Ran one')],
    };
    const state = stateOf(paragraph('a1a1a1a1', 'Intro'), embed, script);
    const refusal = (...edits: AutomationEdit[]) => {
      const result = applyEdits(state, edits, AGENT);
      return result.ok ? null : result.error.kind;
    };
    expect(refusal({ op: 'replaceText', at: { elementId: 'c3c3c3c3' }, text: 'Total 0' })).toBe(
      'locked',
    );
    expect(refusal({ op: 'insertText', at: { elementId: 'd4d4d4d4' }, text: '!' })).toBe('locked');
    expect(refusal({ op: 'deleteBlock', elementId: 'd4d4d4d4' })).toBe('locked');
    expect(
      refusal({ op: 'insertBlocks', after: 'c3c3c3c3', content: [paragraph('e5e5e5e5', 'More')] }),
    ).toBe('locked');
    // A comment changes nothing an embed holds.
    expect(
      refusal({ op: 'comment', at: { elementId: 'c3c3c3c3', from: 0, to: 5 }, text: 'Check' }),
    ).toBeNull();
    // An embed's attributes are the host's too.
    expect(refusal({ op: 'setAttrs', elementId: 'e0000001', attrs: { label: 'Other' } })).toBe(
      'locked',
    );
    const around = apply(
      state,
      [
        { op: 'insertBlocks', after: 'e0000001', content: [paragraph('e5e5e5e5', 'Beside')] },
        { op: 'deleteBlock', elementId: 'f0000001' },
      ],
      AGENT,
    );
    expect(textOf(around.state)).toBe('Intro|Total 42|Beside');
  });

  it('DOCE-AUTOMATION-1.2 edits an element the pages split as one', () => {
    const state = stateOf(paragraph('a1a1a1a1', 'Whole paragraph'));
    const { state: next } = apply(
      state,
      [{ op: 'insertText', at: { elementId: 'a1a1a1a1', from: 5 }, text: ' new' }],
      AGENT,
    );
    expect(textOf(next)).toBe('Whole new paragraph');
  });
});
