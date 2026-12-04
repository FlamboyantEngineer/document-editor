import type { Node } from 'prosemirror-model';
import { type Command, EditorState, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import {
  BASE_TEMPLATE,
  readDocumentFile,
  type StoredNode,
  type TemplateFile,
  writeDocumentFile,
} from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { createDocumentEditing } from './document-editing.js';
import { anyLock, createEditLock } from './edit-lock.js';
import { listSuggestions } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';
import {
  lockedTemplateSections,
  syncTemplateSections,
  templateSectionDrift,
} from './template-sync.js';
import { isSystemChange } from './transaction-kind.js';

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

const TEMPLATE: TemplateFile = {
  ...BASE_TEMPLATE,
  sections: [
    { name: 'cover', required: true, editable: false, content: [paragraph('Cover text')] },
    { name: 'appendix', insertable: true },
    { name: 'signatures', required: true, content: [paragraph('Sign here')] },
  ],
};

const read = (...sections: { name: string | null; editable?: boolean; content: StoredNode[] }[]) =>
  readDocumentFile({ formatVersion: 1, sections }, documentSchema).doc;

// Each section as its name and its blocks' text.
const outline = (doc: Node) =>
  writeDocumentFile(doc).sections.map(
    (section) =>
      `${section.name ?? '-'}:${section.content
        .map((block) => (block.content ?? []).map((child) => child.text ?? '').join(''))
        .join(',')}`,
  );

function run(state: EditorState, command: Command): EditorState {
  let next = state;
  expect(command(state, (tr) => (next = next.apply(tr)))).toBe(true);
  return next;
}

const note = (body: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'footnote', attrs: { id: 'note' }, content: [{ type: 'text', text: body }] }],
});

describe('template sections', () => {
  it('DOCE-SECTIONS-4.2 restores a missing or changed locked note, even when its original id is in use', () => {
    const template: TemplateFile = {
      ...BASE_TEMPLATE,
      sections: [
        { name: 'body' },
        { name: 'notes', required: true, editable: false, content: [note('Fixed note')] },
      ],
    };
    const noteEdit = read({ name: 'notes', content: [note('Changed body only')] });
    expect(templateSectionDrift(noteEdit, template)).toEqual([{ kind: 'stale', name: 'notes' }]);
    const body = { name: 'body', content: [note('Existing note')] };
    for (const doc of [read(body), read(body, { name: 'notes', content: [note('Stale note')] })]) {
      const state = run(EditorState.create({ doc }), syncTemplateSections(template));
      const notes = writeDocumentFile(state.doc).sections.map(
        (section) => section.content[0]?.content?.[0],
      );
      expect(notes.map((node) => node?.content?.[0]?.text)).toEqual([
        'Existing note',
        'Fixed note',
      ]);
      expect(notes[0]?.attrs?.id).not.toBe(notes[1]?.attrs?.id);
      expect(templateSectionDrift(state.doc, template)).toEqual([]);
    }
  });

  it('DOCE-SECTIONS-4.1 finds the sections that drifted from the template', () => {
    const doc = read(
      { name: 'cover', content: [paragraph('Edited cover')] },
      { name: null, content: [paragraph('Body')] },
      { name: 'annex', content: [paragraph('Old annex')] },
    );
    expect(templateSectionDrift(doc, TEMPLATE)).toEqual([
      { kind: 'missing', name: 'signatures' },
      { kind: 'stale', name: 'cover' },
      { kind: 'unexpected', name: 'annex' },
    ]);
    const kept = read(
      { name: 'cover', content: [paragraph('Cover text')] },
      { name: 'signatures', content: [paragraph('Signed')] },
    );
    expect(templateSectionDrift(kept, TEMPLATE)).toEqual([]);
  });

  it('DOCE-SECTIONS-4.2 brings the sections back in line with the template', () => {
    let state = EditorState.create({
      doc: read(
        { name: 'cover', content: [paragraph('Edited cover')] },
        { name: null, content: [paragraph('Body')] },
        { name: 'annex', content: [paragraph('Old annex')] },
      ),
    });
    state = run(state, syncTemplateSections(TEMPLATE));
    expect(outline(state.doc)).toEqual([
      'cover:Cover text',
      '-:Body',
      '-:Old annex',
      'signatures:Sign here',
    ]);
    expect(syncTemplateSections(TEMPLATE)(state)).toBe(false);
  });

  it('DOCE-SECTIONS-4.2 adds a missing section ahead of the sections the template places after it', () => {
    const template: TemplateFile = {
      ...BASE_TEMPLATE,
      sections: [
        { name: 'cover', required: true, content: [paragraph('Cover text')] },
        { name: 'summary', required: true, content: [paragraph('Summary text')] },
        { name: 'appendix', insertable: true },
      ],
    };
    const state = EditorState.create({
      doc: read(
        { name: 'cover', content: [paragraph('Cover text')] },
        { name: null, content: [paragraph('Body')] },
        { name: 'appendix', content: [paragraph('More')] },
        { name: null, content: [paragraph('Notes')] },
      ),
    });
    expect(outline(run(state, syncTemplateSections(template)).doc)).toEqual([
      'cover:Cover text',
      '-:Body',
      'summary:Summary text',
      'appendix:More',
      '-:Notes',
    ]);
  });

  it("DOCE-SECTIONS-4.4 moves the template's sections into its order, the plain ones staying put", () => {
    const doc = read(
      { name: 'signatures', content: [paragraph('Signed')] },
      { name: null, content: [paragraph('Body')] },
      { name: 'appendix', content: [paragraph('More')] },
      { name: 'cover', content: [paragraph('Cover text')] },
    );
    expect(templateSectionDrift(doc, TEMPLATE)).toEqual([
      { kind: 'misplaced', name: 'appendix' },
      { kind: 'misplaced', name: 'cover' },
    ]);
    const state = run(EditorState.create({ doc }), syncTemplateSections(TEMPLATE));
    expect(outline(state.doc)).toEqual([
      'cover:Cover text',
      'appendix:More',
      'signatures:Signed',
      '-:Body',
    ]);
    expect(templateSectionDrift(state.doc, TEMPLATE)).toEqual([]);
  });

  it('DOCE-SECTIONS-4.2 DOCE-EDITING-3.2 brings a locked section back in line as a system change outside the history', () => {
    const state = EditorState.create({
      doc: read(
        { name: 'cover', content: [paragraph('Edited cover')] },
        { name: 'signatures', content: [paragraph('Signed')] },
      ),
      plugins: createDocumentEditing(documentSchema, { template: () => TEMPLATE }),
    });
    const sent: Transaction[] = [];
    expect(syncTemplateSections(TEMPLATE)(state, (tr) => sent.push(tr))).toBe(true);
    const [tr] = sent;
    if (!tr) throw new Error('No transaction');
    expect(isSystemChange(tr)).toBe(true);
    expect(tr.getMeta('addToHistory')).toBe(false);
    expect(outline(state.apply(tr).doc)).toEqual(['cover:Cover text', 'signatures:Signed']);
  });

  it('DOCE-SUGGESTIONS-1.5 brings sections back in line while the writer suggests, suggesting nothing', () => {
    const state = EditorState.create({
      doc: read(
        { name: 'cover', content: [paragraph('Edited cover')] },
        { name: 'signatures', content: [paragraph('Signed')] },
      ),
      plugins: createDocumentEditing(documentSchema, { template: () => TEMPLATE }),
    });
    const sent: Transaction[] = [];
    syncTemplateSections(TEMPLATE)(state, (tr) => sent.push(tr));
    const [tr] = sent;
    if (!tr) throw new Error('No transaction');
    // The editor rewrites the writer's changes as suggestions; this one it leaves as it is.
    const suggested = suggestTransaction(tr, state, { author: 'reviewer' });
    expect(suggested).toBe(tr);
    const synced = state.apply(tr);
    expect(listSuggestions(synced.doc)).toEqual([]);
    expect(outline(synced.doc)).toEqual(['cover:Cover text', 'signatures:Signed']);
  });

  it('DOCE-SECTIONS-4.3 locks the sections the writer cannot edit', () => {
    const doc = read(
      { name: 'cover', content: [paragraph('Cover text')] },
      { name: null, content: [paragraph('Body')] },
    );
    const isLocked = anyLock(
      lockedTemplateSections(() => TEMPLATE),
      () => false,
    );
    const state = EditorState.create({ doc, plugins: [createEditLock({ isLocked })] });
    let cover = -1;
    let body = -1;
    doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Cover text') cover = pos;
      if (node.isText && node.text === 'Body') body = pos;
    });
    expect(isLocked(doc, cover + 1)).toBe(true);
    expect(isLocked(doc, body + 1)).toBe(false);
    expect(state.apply(state.tr.insertText('x', cover + 1)).doc.eq(doc)).toBe(true);
    expect(state.apply(state.tr.insertText('x', body + 1)).doc.eq(doc)).toBe(false);
  });

  it('DOCE-SECTIONS-4.3 follows the template as it is now, over the lock a section stored', () => {
    const doc = read(
      { name: 'appendix', editable: false, content: [paragraph('Extra')] },
      { name: 'annex', editable: false, content: [paragraph('Old annex')] },
    );
    const isLocked = lockedTemplateSections(() => TEMPLATE);
    const at = (value: string) => {
      let found = -1;
      doc.descendants((node, pos) => {
        if (node.isText && node.text === value) found = pos;
      });
      return found + 1;
    };
    expect(isLocked(doc, at('Extra'))).toBe(false);
    expect(isLocked(doc, at('Old annex'))).toBe(true);
  });

  it('DOCE-SECTIONS-4.1 ignores element identity and script output, but not settings', () => {
    const script = (source: string, ...content: StoredNode[]): StoredNode => ({
      type: 'script',
      attrs: { source },
      content,
    });
    const template: TemplateFile = {
      ...BASE_TEMPLATE,
      sections: [
        {
          name: 'cover',
          editable: false,
          content: [paragraph('Cover text'), script('return rows();')],
        },
      ],
    };
    const ran = read({
      name: 'cover',
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a1b2c3d4' },
          content: [{ type: 'text', text: 'Cover text' }],
        },
        {
          ...script('return rows();', paragraph('Row one')),
          attrs: {
            source: 'return rows();',
            renderedAt: '2026-01-01T00:00:00Z',
            provenance: { origin: 'sample' },
            signatures: [{ signer: 'Reviewer' }],
          },
        },
      ],
    });
    expect(templateSectionDrift(ran, template)).toEqual([]);
    const changed = read({
      name: 'cover',
      content: [paragraph('Cover text'), script('return other();', paragraph('Row one'))],
    });
    expect(templateSectionDrift(changed, template)).toEqual([{ kind: 'stale', name: 'cover' }]);
    const restyled = read({
      name: 'cover',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Cover text' }] },
        script('return rows();'),
      ],
    });
    expect(templateSectionDrift(restyled, template)).toEqual([{ kind: 'stale', name: 'cover' }]);
  });

  it('DOCE-SECTIONS-4.2 keeps the output and run record of each script the template still has', () => {
    const script = (source: string, ...content: StoredNode[]): StoredNode => ({
      type: 'script',
      attrs: { source },
      content,
    });
    const template: TemplateFile = {
      ...BASE_TEMPLATE,
      sections: [
        {
          name: 'cover',
          editable: false,
          content: [paragraph('Cover text'), script('return rows();'), script('return totals();')],
        },
      ],
    };
    const ran: StoredNode = {
      ...script('return rows();', paragraph('Row one')),
      attrs: { source: 'return rows();', provenance: { origin: 'sample' } },
    };
    let state = EditorState.create({
      doc: read({
        name: 'cover',
        content: [paragraph('Edited'), ran],
      }),
    });
    state = run(state, syncTemplateSections(template));
    const blocks = writeDocumentFile(state.doc).sections[0]?.content ?? [];
    expect(blocks.filter((block) => block.type === 'script')).toMatchObject([
      ran,
      { type: 'script', attrs: { source: 'return totals();' } },
    ]);
    expect(templateSectionDrift(state.doc, template)).toEqual([]);
  });

  it('DOCE-SECTIONS-4.2 gives the content it brings back element ids', () => {
    let state = EditorState.create({
      doc: read(
        { name: 'cover', content: [paragraph('Edited')] },
        { name: 'signatures', content: [] },
      ),
    });
    state = run(state, syncTemplateSections(TEMPLATE));
    const ids = writeDocumentFile(state.doc).sections.flatMap((section) =>
      section.content.map((block) => block.attrs?.id),
    );
    expect(ids).toHaveLength(2);
    expect(ids.every((id) => isString(id) && /^[a-f0-9]{8}$/.test(id))).toBe(true);
  });
});
