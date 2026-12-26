// Reference changes while suggesting, through a guarded room: removing a reference is a suggestion
// another reader can reject, and every Tools entry and reference command a suggesting writer is
// offered is either unavailable or admitted, so a writer who may only suggest is never cut off
// (DOCE-SUGGESTIONS-1.17, DOCE-SUGGESTIONS-3.7, DOCE-EDITOR-4.17).
import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import type { Node } from 'prosemirror-model';
import type { Command } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { createEditorContext } from '../components/document-editor/editor-context.js';
import { DEFAULT_EDITOR_LABELS } from '../components/document-editor/editor-labels.js';
import { toolsEntries } from '../components/document-editor/tools-entries.js';
import {
  insertReference,
  listReferences,
  refreshReferenceStatus,
  removeReference,
} from '../engine/index.js';
import { listReferenceTargets } from '../engine/reference-targets.js';
import {
  acceptAllSuggestions,
  listSuggestions,
  rejectAllSuggestions,
} from '../engine/suggestion-decisions.js';
import { createMemoryHost, type GlossaryAdapter } from '../host/index.js';
import type { StoredNode } from '../model/index.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};
const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };

const content: StoredNode[] = [
  {
    type: 'heading',
    attrs: { id: 'a1000001', level: 1 },
    content: [{ type: 'text', text: 'Aims' }],
  },
  {
    type: 'paragraph',
    content: [
      { type: 'text', text: 'See ' },
      {
        type: 'text',
        text: 'the aims',
        marks: [{ type: 'reference', attrs: { target: 'a1000001' } }],
      },
      { type: 'text', text: ' and ' },
      {
        type: 'abbreviation',
        attrs: { entry: 'g1', abbreviation: 'GSE', expansion: 'Ground support' },
      },
      { type: 'text', text: '.' },
    ],
  },
];

const text = (doc: Node | null) => doc?.textBetween(0, doc.content.size, '|', '￼');

const writersOf = () => guardedWriters(content, { lin: SUGGESTER, ada: EDITOR });

// A glossary whose one entry now reads otherwise than the document's abbreviation.
function glossary(): GlossaryAdapter {
  const { glossary: kept } = createMemoryHost();
  if (!kept) throw new Error('The memory host keeps a glossary.');
  const entry = {
    id: 'g1',
    abbreviation: 'GSE',
    expansion: 'Ground support equipment',
    archivedAt: null,
    createdBy: 'ada',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
  return { ...kept, resolve: () => Promise.resolve({ ok: true, value: [entry] }) };
}

const settled = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe('reference changes while suggesting, in a guarded room', () => {
  it('DOCE-SUGGESTIONS-1.17 DOCE-REFERENCES-1.4 removes a reference as a suggestion the room admits, which rejecting takes back', () => {
    const { writers, sync, refused, room } = writersOf();
    const { lin, ada } = writers;
    sync();
    lin.select(textAt(lin.state.doc, 'the aims') + 2);
    lin.run(removeReference);
    sync();
    expect(refused).toEqual([]);
    const shared = room();
    expect(shared && listSuggestions(shared).map(({ author }) => author)).toEqual(['lin']);
    // The text reads once with the suggestion accepted, and the reference is gone only then.
    expect(shared && listReferences(shared)).toHaveLength(1);
    ada.run(rejectAllSuggestions);
    sync();
    expect(text(room())).toBe('Aims|See the aims and ￼.');
    expect(listReferences(ada.state.doc).map((each) => String(each.mark.attrs.targetId))).toEqual([
      'a1000001',
    ]);
    expect(listSuggestions(ada.state.doc)).toEqual([]);
  });

  it('DOCE-SUGGESTIONS-1.17 DOCE-REFERENCES-1.4 leaves the text without its reference once the removal is accepted', () => {
    const { writers, sync, refused, room } = writersOf();
    const { lin, ada } = writers;
    sync();
    lin.select(textAt(lin.state.doc, 'the aims') + 2);
    lin.run(removeReference);
    sync();
    ada.run(acceptAllSuggestions);
    sync();
    expect(refused).toEqual([]);
    const shared = room();
    expect(text(shared)).toBe('Aims|See the aims and ￼.');
    expect(shared && listReferences(shared)).toEqual([]);
    expect(shared && listSuggestions(shared)).toEqual([]);
  });

  it('DOCE-SUGGESTIONS-3.7 DOCE-EDITOR-4.17 offers a suggesting writer only Tools entries the room admits', async () => {
    const { writers, sync, refused, room } = writersOf();
    const { lin } = writers;
    sync();
    const view = lin.view();
    const context = createEditorContext(view, lin.state, {
      isEditable: true,
      isSuggesting: true,
      labels: DEFAULT_EDITOR_LABELS,
      run: (command: Command) => {
        lin.run(command);
      },
    });
    const entries = toolsEntries(context, {
      view,
      template: BASE_TEMPLATE,
      glossary: glossary(),
      variables: { value: () => 'A title' },
      scriptRunner: createMemoryHost({ scripts: () => [] }).scripts,
    });
    const offered = entries.filter(
      (entry): entry is MenuEntry & { onAction: () => void } =>
        'onAction' in entry && entry.onAction !== undefined && entry.isDisabled !== true,
    );
    expect(
      entries.filter((entry) => 'isDisabled' in entry && entry.isDisabled).map((entry) => entry.id),
    ).toEqual(['update-references', 'update-variables', 'run-all-scripts']);
    for (const entry of offered) {
      entry.onAction();
      await settled();
      sync();
    }
    expect(refused).toEqual([]);
    // Updating the abbreviation was suggested, and the room holds what the writer's editor does.
    expect(listSuggestions(lin.state.doc).length).toBeGreaterThan(0);
    expect(room()?.eq(lin.state.doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-3.7 keeps a suggesting writer in the room through every reference command', () => {
    const { writers, sync, refused, room } = writersOf();
    const { lin } = writers;
    sync();
    const at = () => textAt(lin.state.doc, 'the aims') + 2;
    const aims = () => {
      const target = listReferenceTargets(lin.state.doc, BASE_TEMPLATE).find(
        (each) => each.id === 'a1000001',
      );
      if (!target) throw new Error('The heading is no target.');
      return target;
    };
    const commands: [string, Command][] = [
      ['refresh status', refreshReferenceStatus],
      ['change', insertReference({ kind: 'internal', target: aims(), text: 'Aims' })],
      ['remove', removeReference],
    ];
    for (const [, command] of commands) {
      lin.select(at());
      lin.run(command);
      sync();
    }
    lin.select(textAt(lin.state.doc, 'See'));
    lin.run(insertReference({ kind: 'internal', target: aims(), text: 'heading' }));
    sync();
    expect(refused).toEqual([]);
    expect(room()?.eq(lin.state.doc)).toBe(true);
  });
});
