import { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { appendElement } from '../../test/elements.js';
import { createWordListProofer, type ProofingIssue } from '../host/index.js';
import { readDocumentFile, type StoredNode, writeDocumentFile } from '../model/index.js';
import { createEditLock } from './edit-lock.js';
import {
  createProofing,
  getProofingUpdate,
  isProofingPending,
  proofingKey,
  type SourcedIssue,
} from './proofing.js';
import {
  addProofingWord,
  countAlikeIssues,
  countDocumentIssues,
  disableProofingRule,
  findProofingIssueAt,
  ignoreProofingIssue,
  ignoreProofingOnce,
  listProofingIssues,
  PROOFING_FLASH,
  recheckProofing,
  replaceAllProofingIssues,
  replaceProofingIssue,
  revealSelectedProofingIssue,
  selectNextProofingIssue,
  setProofingLanguage,
} from './proofing-commands.js';
import { proofingTextKey, splitTextSegments } from './proofing-text.js';

const text = (value: string, marks?: StoredNode['marks']): StoredNode => {
  const node: StoredNode = { type: 'text', text: value };
  if (marks) node.marks = marks;
  return node;
};
const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });

const newProofer = () =>
  createWordListProofer({
    corrections: { teh: ['the'], recieve: ['receive'], x: ['word'] },
    grammar: { 'a apple': { message: 'Use an before a vowel.', suggestions: ['an apple'] } },
  });

function stateOf(...content: StoredNode[]) {
  const proofer = newProofer();
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  return EditorState.create({ doc, plugins: [createProofing({ proofer })] });
}

// The state once the proofer's answer for every unchecked text has come back, as the plugin's view
// dispatches it.
async function checked(state: EditorState): Promise<EditorState> {
  const texts: string[] = [];
  state.doc.descendants((node) => {
    if (!node.isTextblock) return true;
    let value = '';
    node.forEach((child) => {
      const skipped = child.marks.some((mark) => ['code', 'deletion'].includes(mark.type.name));
      value += child.isText ? (skipped ? ' '.repeat(child.text?.length ?? 0) : child.text) : ' ';
    });
    if (value.trim()) texts.push(value);
    return false;
  });
  const proofer = proofingKey.getState(state)?.proofers[0];
  if (!proofer) throw new Error('The document is proofed');
  const checked = await proofer.check(
    texts.map((value) => ({ text: value })),
    { signal: new AbortController().signal },
  );
  if (!checked.ok) throw new Error('The word-list proofer answers');
  const found = checked.value;
  const results = new Map<string, readonly SourcedIssue[]>(
    texts.map((value, index) => [
      proofingTextKey({ text: value, language: null }),
      (found[index] ?? []).map((issue: ProofingIssue) => ({ ...issue, source: 0 })),
    ]),
  );
  return state.apply(state.tr.setMeta(proofingKey, { results, status: 'ready' }));
}

function run(state: EditorState, command: Command): EditorState {
  let next = state;
  expect(command(state, (tr) => (next = next.apply(tr)))).toBe(true);
  return next;
}

const issueTexts = (state: EditorState) =>
  listProofingIssues(state).map((issue) => `${issue.kind}:${issue.text}`);

describe('proofing', () => {
  it('DOCE-PROOFING-1.2 marks the issues the proofer finds, in document order', async () => {
    const state = await checked(
      stateOf(paragraph(text('Teh report.')), paragraph(text('We recieve a apple.'))),
    );
    expect(issueTexts(state)).toEqual(['spelling:Teh', 'spelling:recieve', 'grammar:a apple']);
    const first = listProofingIssues(state)[0];
    expect(first?.suggestions).toEqual(['The']);
    expect(state.doc.textBetween(first?.from ?? 0, first?.to ?? 0)).toBe('Teh');
    const grammar = findProofingIssueAt(state, (listProofingIssues(state)[2]?.from ?? 0) + 1);
    expect(grammar?.message).toBe('Use an before a vowel.');
  });

  it('DOCE-PROOFING-1.2 reads only the marked ranges at the requested position', async () => {
    const state = await checked(
      stateOf(...Array.from({ length: 200 }, () => paragraph(text('teh')))),
    );
    const last = listProofingIssues(state).at(-1);
    if (!last) throw new Error('The last issue is marked');
    const reads = vi.spyOn(Node.prototype, 'textBetween');
    expect(findProofingIssueAt(state, last.to)?.key).toBe(last.key);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('DOCE-PROOFING-1.3 DOCE-PROOFING-3.1 checks only touched issues while typing and counting', async () => {
    const state = await checked(
      stateOf(...Array.from({ length: 200 }, () => paragraph(text('teh')))),
    );
    const [first, second] = listProofingIssues(state);
    if (!first || !second) throw new Error('Both spelling issues are marked');
    const reads = vi.spyOn(Node.prototype, 'textBetween');
    const typed = state.apply(state.tr.insertText('!', first.from + 1));
    expect(countDocumentIssues(typed)).toBe(199);
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockRestore();
    expect(findProofingIssueAt(typed, second.from + 1)).toMatchObject({
      from: second.from + 1,
      text: 'teh',
    });
    const deleted = typed.apply(typed.tr.delete(second.from + 1, second.to + 1));
    expect(countDocumentIssues(deleted)).toBe(198);
    expect(listProofingIssues(deleted)).toHaveLength(198);
  });

  it('DOCE-PROOFING-3.1 counts only live marks through decisions, rechecks and multi-step edits', async () => {
    const state = await checked(stateOf(paragraph(text('teh and teh and recieve'))));
    const [first, second, third] = listProofingIssues(state);
    if (!first || !second || !third) throw new Error('Three spelling issues are marked');
    const ignored = run(state, ignoreProofingOnce(first));
    expect(countDocumentIssues(ignored)).toBe(2);
    expect(countDocumentIssues(run(ignored, ignoreProofingIssue(second)))).toBe(1);
    expect(countDocumentIssues(run(ignored, recheckProofing))).toBe(0);
    const edited = ignored.apply(
      ignored.tr.delete(third.from, third.to).insertText('x', second.from + 1),
    );
    expect(countDocumentIssues(edited)).toBe(0);
    expect(listProofingIssues(edited)).toEqual([]);
  });

  it('DOCE-PROOFING-1.1 leaves out code and text a suggestion deletes', async () => {
    const state = await checked(
      stateOf(
        paragraph(
          text('teh', [{ type: 'code' }]),
          text(' recieve', [{ type: 'deletion', attrs: { id: 's1', author: 'lab' } }]),
          text(' and teh'),
        ),
        {
          type: 'codeBlock',
          content: [text('teh')],
        },
      ),
    );
    expect(issueTexts(state)).toEqual(['spelling:teh']);
    expect(listProofingIssues(state)[0]?.from).toBeGreaterThan(12);
  });

  it.each(['code', 'deletion'])(
    'DOCE-PROOFING-1.3 DOCE-PROOFING-2.1 removes a previously reported issue immediately when part of it receives a %s mark',
    async (mark) => {
      const ready = await checked(stateOf(paragraph(text('teh cat, teh dog'))));
      const [first, second] = listProofingIssues(ready);
      if (!first || !second) throw new Error('Both spelling issues are marked');
      const attrs = mark === 'deletion' ? { id: 's1', author: 'lab' } : undefined;
      const marked = ready.apply(
        ready.tr.addMark(first.from + 1, first.to, documentSchema.mark(mark, attrs)),
      );
      expect(listProofingIssues(marked).map(({ key }) => key)).toEqual([second.key]);
      expect(proofingKey.getState(marked)?.decorations.find(first.from, first.to)).toHaveLength(0);
      expect(replaceProofingIssue(first, 'the')(marked)).toBe(false);
      expect(replaceProofingIssue(second, 'the')(marked)).toBe(true);
    },
  );

  it('DOCE-PROOFING-1.3 drops the mark of a word the writer changes until it is checked again', async () => {
    const state = await checked(stateOf(paragraph(text('Teh report and teh end.'))));
    const [first] = listProofingIssues(state);
    if (!first) throw new Error('An issue is marked');
    const typed = state.apply(state.tr.insertText('x', first.from + 1));
    expect(issueTexts(typed)).toEqual(['spelling:teh']);
    const moved = listProofingIssues(typed)[0];
    expect(typed.doc.textBetween(moved?.from ?? 0, moved?.to ?? 0)).toBe('teh');
  });

  it('DOCE-PROOFING-2.1 replaces an issue with a suggestion, keeping its marks', async () => {
    const state = await checked(stateOf(paragraph(text('Teh report', [{ type: 'strong' }]))));
    const [issue] = listProofingIssues(state);
    if (!issue) throw new Error('An issue is marked');
    const next = run(state, replaceProofingIssue(issue, 'The'));
    expect(next.doc.textBetween(0, next.doc.content.size)).toBe('The report');
    expect(
      next.doc
        .resolve(issue.from + 1)
        .marks()
        .map((mark) => mark.type.name),
    ).toEqual(['strong']);
    expect(replaceProofingIssue(issue, 'The')(next)).toBe(false);
  });

  it('DOCE-PROOFING-2.1 deletes an issue for an empty suggestion', async () => {
    const state = await checked(stateOf(paragraph(text('teh.'))));
    const [issue] = listProofingIssues(state);
    if (!issue) throw new Error('An issue is marked');
    const next = run(state, replaceProofingIssue(issue, ''));
    expect(next.doc.textBetween(0, next.doc.content.size)).toBe('.');
    expect(next.selection.from).toBe(issue.from);
  });

  it.each([
    ['Replace', replaceProofingIssue],
    ['Replace All', replaceAllProofingIssues],
  ] as const)(
    'DOCE-PROOFING-2.1 DOCE-PROOFING-2.4 keeps a one-character comment anchor through %s',
    async (_label, replace) => {
      const marks = [{ type: 'comment', attrs: { thread: 'thread-1' } }];
      const state = await checked(
        stateOf(paragraph(text('Before '), text('x', marks), text(' after'))),
      );
      const [issue] = listProofingIssues(state);
      if (!issue) throw new Error('An issue is marked');
      const stored = writeDocumentFile(run(state, replace(issue, 'word')).doc);
      expect(stored.sections[0]?.content[0]?.content).toEqual([
        text('Before '),
        text('word', marks),
        text(' after'),
      ]);
    },
  );

  it('DOCE-PROOFING-2.2 DOCE-PROOFING-3.3 DOCE-HOST-1.7 ignores a word everywhere and adds it to the dictionary', async () => {
    const state = await checked(stateOf(paragraph(text('teh and teh and recieve'))));
    const [issue] = listProofingIssues(state);
    if (!issue) throw new Error('An issue is marked');
    expect(issueTexts(run(state, ignoreProofingIssue(issue)))).toEqual(['spelling:recieve']);
    const added = run(state, addProofingWord(issue));
    expect(issueTexts(added)).toEqual(['spelling:recieve']);
    const proofer = proofingKey.getState(added)?.proofers[0];
    const again = await proofer?.check([{ text: 'teh' }], {
      signal: new AbortController().signal,
    });
    expect(again).toEqual({ ok: true, value: [[]] });
  });

  it('DOCE-PROOFING-2.3 selects the next issue after the selection, wrapping around', async () => {
    let state = await checked(stateOf(paragraph(text('teh one, recieve two'))));
    const [first, second] = listProofingIssues(state);
    state = run(state, selectNextProofingIssue);
    expect(state.selection.from).toBe(first?.from);
    state = run(state, selectNextProofingIssue);
    expect(state.selection.from).toBe(second?.from);
    state = state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)));
    state = run(state, selectNextProofingIssue);
    expect(state.selection.from).toBe(first?.from);
    expect(selectNextProofingIssue(stateOf(paragraph(text('Clean'))))).toBe(false);
  });

  it('DOCE-PROOFING-3.6 flashes the issue it reveals as a decoration the view draws', async () => {
    vi.useFakeTimers();
    try {
      const state = await checked(stateOf(paragraph(text('A teh report.'))));
      const view = new EditorView(document.createElement('div'), { state });
      selectNextProofingIssue(view.state, view.dispatch);
      expect(revealSelectedProofingIssue(view)).toMatchObject({ index: 0, total: 1 });
      expect(view.dom.querySelector('[data-proofing-flash]')?.textContent).toBe('teh');
      vi.advanceTimersByTime(PROOFING_FLASH);
      expect(view.dom.querySelector('[data-proofing-flash]')).toBeNull();
      expect(view.dom.querySelector('[data-proofing-issue]')?.textContent).toBe('teh');
      view.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('DOCE-PROOFING-1.4 commits proofing results on a state the writer has typed past', async () => {
    const state = stateOf(paragraph(text('Teh report')));
    const stale = (await checked(state)).tr;
    const results = new Map([
      [
        proofingTextKey({ text: 'Teh report', language: null }),
        [{ from: 0, to: 3, kind: 'spelling' as const, suggestions: ['The'], source: 0 }],
      ],
    ]);
    const late = state.tr.setMeta(proofingKey, { results, status: 'ready' });
    const typed = state.apply(state.tr.insertText('!', state.doc.content.size - 2));
    const update = getProofingUpdate(late);
    if (!update) throw new Error('A proofing transaction has an update');
    const next = update(typed);
    expect(next.doc.textBetween(0, next.doc.content.size)).toContain('!');
    expect(getProofingUpdate(stale.insertText('x', 4))).toBeNull();
  });

  it('DOCE-PROOFING-1.4 commits results held for a press once a native drag ends it', async () => {
    const doc = stateOf(paragraph(text('teh cat'))).doc;
    const plugins = [createProofing({ proofer: newProofer(), delay: 0 })];
    const view = new EditorView(appendElement(document.body, 'div'), {
      state: EditorState.create({ doc, plugins }),
      // The press only: no selection is made from it.
      handleDOMEvents: { mousedown: () => true },
    });
    try {
      view.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      // A native drag fires dragend, and no mouseup, when it ends.
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      expect(issueTexts(view.state)).toEqual([]);
      view.dom.dispatchEvent(new Event('dragend', { bubbles: true }));
      await vi.waitFor(() => {
        expect(issueTexts(view.state)).toEqual(['spelling:teh']);
      });
    } finally {
      view.destroy();
      document.body.replaceChildren();
    }
  });

  it('DOCE-PROOFING-1.4 keeps a pending result through a second press before the first release settles', async () => {
    const doc = stateOf(paragraph(text('teh cat'))).doc;
    const view = new EditorView(appendElement(document.body, 'div'), {
      state: EditorState.create({
        doc,
        plugins: [createProofing({ proofer: newProofer(), delay: 0 })],
      }),
      handleDOMEvents: { mousedown: () => true },
    });
    try {
      view.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      view.dom.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      view.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      expect(issueTexts(view.state)).toEqual([]);
      view.dom.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await vi.waitFor(() => expect(issueTexts(view.state)).toEqual(['spelling:teh']));
    } finally {
      view.destroy();
      document.body.replaceChildren();
    }
  });

  it('DOCE-PROOFING-2.4 replaces every issue like one as one change', async () => {
    const state = await checked(stateOf(paragraph(text('teh one and teh two, recieve'))));
    const [first] = listProofingIssues(state);
    if (!first) throw new Error('An issue is marked');
    expect(countAlikeIssues(state, first)).toBe(2);
    const next = run(state, replaceAllProofingIssues(first, 'the'));
    expect(next.doc.textBetween(0, next.doc.content.size)).toBe('the one and the two, recieve');
  });

  it('DOCE-PROOFING-2.1 DOCE-PROOFING-2.4 changes only editable occurrences and refuses an entirely protected batch', async () => {
    const state = await checked(stateOf(paragraph(text('teh teh'))));
    const [first, second] = listProofingIssues(state);
    if (!first || !second) throw new Error('Two issues are marked');
    const lock = (...positions: number[]) =>
      state.reconfigure({
        plugins: [
          ...state.plugins,
          createEditLock({ isLocked: (_doc, pos) => positions.includes(pos) }),
        ],
      });
    const mixed = lock(first.from + 1);
    const dispatch = vi.fn();
    expect(replaceProofingIssue(first, 'the')(mixed, dispatch)).toBe(false);
    const replaced = run(mixed, replaceAllProofingIssues(first, 'the'));
    const stored = writeDocumentFile(replaced.doc);
    expect(stored.sections[0]?.content[0]?.content?.[0]?.text).toBe('teh the');
    expect(listProofingIssues(replaced).map(({ from }) => from)).toEqual([first.from]);

    const protectedState = lock(first.from + 1, second.from + 1);
    const replaceAll = replaceAllProofingIssues(first, 'the');
    expect(replaceAll(protectedState)).toBe(false);
    expect(replaceAll(protectedState, dispatch)).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('DOCE-PROOFING-2.4 skips a range that becomes protected during a batch', async () => {
    const state = await checked(stateOf(paragraph(text('teh teh'))));
    const [first] = listProofingIssues(state);
    if (!first) throw new Error('An issue is marked');
    const locked = state.reconfigure({
      plugins: [
        ...state.plugins,
        createEditLock({
          isLocked: (doc, pos) => pos === first.from + 1 && doc.textContent.endsWith('the'),
        }),
      ],
    });
    const { doc } = run(locked, replaceAllProofingIssues(first, 'the'));
    expect(doc.textBetween(0, doc.content.size)).toBe('teh the');
  });

  it('DOCE-PROOFING-2.4 keeps issues in host-owned content while correcting the body', async () => {
    const embed: StoredNode = {
      type: 'embed',
      attrs: { kind: 'data-set', source: 'sample', label: 'Sample', snapshot: '1' },
      content: [paragraph(text('teh'))],
    };
    const state = await checked(stateOf(embed, paragraph(text('teh'))));
    const [inEmbed] = listProofingIssues(state);
    if (!inEmbed) throw new Error('An issue is marked');
    const { doc } = run(state, replaceAllProofingIssues(inEmbed, 'the'));
    expect(doc.textBetween(0, doc.content.size, '|')).toBe('teh|the');
  });

  it('DOCE-PROOFING-2.5 ignores one issue alone', async () => {
    const state = await checked(stateOf(paragraph(text('teh one and teh two'))));
    const [first] = listProofingIssues(state);
    if (!first) throw new Error('An issue is marked');
    const next = run(state, ignoreProofingOnce(first));
    expect(listProofingIssues(next).map((issue) => issue.from)).toEqual([
      listProofingIssues(state)[1]?.from,
    ]);
  });

  it('DOCE-PROOFING-2.6 turns a rule off, in the proofer too', async () => {
    const state = await checked(stateOf(paragraph(text('We saw a apple and a apple.'))));
    const [issue] = listProofingIssues(state);
    expect(issue?.rule?.id).toBe('a apple');
    if (!issue) throw new Error('An issue is marked');
    const next = run(state, disableProofingRule(issue));
    expect(listProofingIssues(next)).toEqual([]);
    const proofer = proofingKey.getState(next)?.proofers[0];
    const again = await proofer?.check([{ text: 'a apple' }], {
      signal: new AbortController().signal,
    });
    expect(again).toEqual({ ok: true, value: [[]] });
  });

  it('DOCE-PROOFING-2.7 checks the document again in another language', async () => {
    const state = await checked(stateOf(paragraph(text('teh text'))));
    expect(isProofingPending(state)).toBe(false);
    const french = run(state, setProofingLanguage('fr'));
    expect(proofingKey.getState(french)?.language).toBe('fr');
    expect(listProofingIssues(french)).toEqual([]);
    expect(isProofingPending(french)).toBe(true);
    expect(setProofingLanguage('fr')(french)).toBe(false);
    const again = run(french, recheckProofing);
    expect(isProofingPending(again)).toBe(true);
  });

  it('DOCE-PROOFING-1.5 cuts a long text into segments of whole words', () => {
    const segments = splitTextSegments('One two. Three four five. Six', 12);
    expect(segments.map((segment) => segment.text)).toEqual([
      'One two. ',
      'Three four ',
      'five. Six',
    ]);
    expect(segments.map((segment) => segment.offset)).toEqual([0, 9, 20]);
    expect(splitTextSegments('Short', 12)).toEqual([{ text: 'Short', offset: 0 }]);
  });

  it.each([0, -2, Number.NaN, 0.5])(
    'DOCE-PROOFING-1.5 always advances by a full character with a limit of %s',
    (limit) => {
      expect(splitTextSegments('ABC', limit)).toEqual([
        { text: 'A', offset: 0 },
        { text: 'B', offset: 1 },
        { text: 'C', offset: 2 },
      ]);
    },
  );

  it('DOCE-PROOFING-1.6 keeps whether the proofers answered', () => {
    const state = stateOf(paragraph(text('Some text')));
    const meta = { results: new Map(), status: 'degraded' };
    const next = state.apply(state.tr.setMeta(proofingKey, meta));
    expect(proofingKey.getState(next)?.status).toBe('degraded');
    expect(proofingKey.getState(run(next, recheckProofing))?.status).toBe('ready');
  });
});
