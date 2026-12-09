import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { parseMarkup } from '../../../test/document-markup.js';
import { findScriptBlockAt, type ShortcutId } from '../../engine/index.js';
import type { ObjectDialog } from './editor-context.js';
import { editorKey } from './editor-keys.js';

// A state with the caret at `pos`.
function stateAt(markup: string, pos: number) {
  const doc = parseMarkup(markup);
  return EditorState.create({ doc, selection: TextSelection.near(doc.resolve(pos)) });
}

const pressed =
  (...keys: ShortcutId[]) =>
  (id: ShortcutId) =>
    keys.includes(id);

const controls = (state = stateAt('<p>Alpha</p>', 2)): Parameters<typeof editorKey>[1] => ({
  startComment: null,
  onDialog: null,
  scripts: false,
  copyLink: null,
  run: () => undefined,
  state,
});

describe('editor keys', () => {
  it('DOCE-EDITOR-6.2 binds the figure, display math, reference and script dialogs where they can insert', () => {
    const opened: ObjectDialog[] = [];
    const options = {
      ...controls(),
      onDialog: (dialog: ObjectDialog) => opened.push(dialog),
      scripts: true,
    };
    for (const key of ['reference', 'figure', 'display-math', 'script'] as const)
      editorKey(pressed(key), options)?.();
    expect(opened).toEqual([
      { kind: 'reference' },
      { kind: 'figure' },
      { kind: 'math', display: true },
      { kind: 'script' },
    ]);
  });

  it('DOCE-EDITOR-6.2 binds no dialog without a way to open one, nor the script dialog without scripts', () => {
    const options = controls();
    expect(editorKey(pressed('reference', 'script'), { ...options, scripts: true })).toBeNull();
    expect(editorKey(pressed('script'), { ...options, onDialog: () => undefined })).toBeNull();
  });

  it('DOCE-EDITOR-6.2 leaves an unmatched key to the editor and falls through an unavailable shortcut', () => {
    const opened: ObjectDialog[] = [];
    const options = {
      ...controls(stateAt('<h1>Heading</h1>', 2)),
      onDialog: (dialog: ObjectDialog) => opened.push(dialog),
    };
    expect(editorKey(pressed(), options)).toBeNull();
    editorKey(pressed('reference', 'display-math'), options)?.();
    expect(opened).toEqual([{ kind: 'math', display: true }]);
  });

  it('DOCE-EDITOR-4.8 puts an empty script block in at once on the script key, then opens its dialog', () => {
    const ran: string[] = [];
    let state = stateAt('<p>Alpha</p>', 2);
    const run = (command: Command) => {
      command(state, (tr) => {
        state = state.apply(tr);
        ran.push('insert');
      });
    };
    const options = {
      ...controls(),
      onDialog: () => ran.push('dialog'),
      scripts: true,
      run,
    };
    editorKey(pressed('script'), { ...options, state })?.();
    expect(ran).toEqual(['insert', 'dialog']);
    expect(findScriptBlockAt(state)?.node.attrs.script).toBe('');
    // In that block, the key edits it and inserts nothing more.
    ran.length = 0;
    editorKey(pressed('script'), { ...options, state })?.();
    expect(ran).toEqual(['dialog']);
  });

  it('DOCE-EDITOR-6.2 binds starting a comment and copying a link while the host takes them', () => {
    const ran: string[] = [];
    const options = {
      ...controls(),
      startComment: () => ran.push('comment'),
      copyLink: () => ran.push('link'),
    };
    editorKey(pressed('comment', 'copy-link'), options)?.();
    editorKey(pressed('copy-link'), options)?.();
    expect(ran).toEqual(['comment', 'link']);
  });
  it('DOCE-COMMENTS-2.47 says why the comment key starts no comment in an empty paragraph', () => {
    const said: string[] = [];
    const comment = (state: EditorState) =>
      editorKey(pressed('comment'), {
        ...controls(state),
        startComment: () => said.push('started'),
        cannotComment: () => said.push('cannot'),
      });
    const markup = '<p>Alpha</p><p></p>';
    const inEmpty = stateAt(markup, parseMarkup(markup).content.size - 1);
    expect(inEmpty.selection.$from.parent.type.name).toBe('paragraph');
    comment(inEmpty)?.();
    comment(stateAt(markup, 2))?.();
    expect(said).toEqual(['cannot', 'started']);
  });
});
