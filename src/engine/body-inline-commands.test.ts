import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema, findNode } from '../../test/document-markup.js';
import { listDocumentRegions, readDocumentFile } from '../model/index.js';
import { insertAbbreviation } from './abbreviations.js';
import { createDocumentEditing } from './document-editing.js';
import { selectBody } from './editing-commands.js';
import { insertFootnote } from './footnotes.js';
import { insertReference } from './references.js';
import { insertTemplateImage } from './template-images.js';
import { insertVariable } from './template-variables.js';

function states() {
  const doc = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: 'one',
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'para0001' },
              content: [{ type: 'text', text: 'Source', marks: [{ type: 'strong' }] }],
            },
          ],
        },
      ],
    },
    documentSchema,
  ).doc;
  const [body] = listDocumentRegions(doc, new Set(['content']));
  if (!body) throw new Error('Missing body');
  const state = EditorState.create({ doc });
  const selected = state.apply(
    state.tr.setSelection(TextSelection.create(doc, body.pos + 2, body.pos + 2 + 'Source'.length)),
  );
  let all = selected;
  selectBody(selected, (tr) => {
    all = selected.apply(tr);
  });
  return { selected, all };
}

const commands: [string, Command][] = [
  ['variable', insertVariable('document.title')],
  [
    'abbreviation',
    insertAbbreviation({ id: 'entry', abbreviation: 'AB', expansion: 'AB expansion' }),
  ],
  [
    'image',
    insertTemplateImage({
      id: 'image',
      name: 'image',
      mediaType: 'image/png',
      width: 150,
      height: 100,
    }),
  ],
  ['footnote', insertFootnote({ newId: () => 'note1' })],
  [
    'reference',
    insertReference({
      kind: 'internal',
      text: 'See heading',
      target: {
        kind: 'heading',
        id: 'h1',
        label: 'Heading',
        number: '1',
        title: 'Heading',
        pos: 0,
      },
    }),
  ],
];

describe('DOCE-EDITING-2.6 inline commands on a selection of one complete body paragraph', () => {
  it.each(commands)('places a %s just as it does over the same selected text', (_name, command) => {
    const { selected, all } = states();
    const apply = (state: EditorState) => {
      let after = state;
      expect(
        command(state, (tr) => {
          after = state.apply(tr);
        }),
      ).toBe(true);
      return after;
    };
    const expected = apply(selected);
    const actual = apply(all);
    expect(actual.doc.toJSON()).toEqual(expected.doc.toJSON());
    expect(actual.selection.toJSON()).toEqual(expected.selection.toJSON());
  });
  it('converts the text to inline math with its existing keyboard command', () => {
    const { all } = states();
    const state = all.reconfigure({ plugins: createDocumentEditing(documentSchema) });
    const view = new EditorView(document.createElement('div'), { state });
    try {
      const key = new KeyboardEvent('keydown', {
        key: 'l',
        code: 'KeyL',
        ctrlKey: true,
        altKey: true,
        cancelable: true,
      });
      expect(view.someProp('handleKeyDown', (handle) => handle(view, key))).toBeTruthy();
      expect(findNode(view.state.doc, 'math_inline')?.textContent).toBe('Source');
    } finally {
      view.destroy();
    }
  });
});
