import { GapCursor } from 'prosemirror-gapcursor';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { madeUpBackspace, madeUpEnter } from '../../test/made-up-keys.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createDocumentEditing, createDocumentKeys } from './document-editing.js';
import {
  createShortcuts,
  DEFAULT_SHORTCUTS,
  formatShortcut,
  formatShortcutLabel,
  getPlatformShortcuts,
  getShortcuts,
  isShortcutId,
  isShortcutPress,
  resolveShortcuts,
  type ShortcutId,
  shortcutsKey,
} from './shortcuts.js';

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const table: StoredNode = {
  type: 'table',
  content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('Cell')] }] }],
};
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

const press = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

function run(state: EditorState, command: Command | undefined): EditorState {
  let next = state;
  expect(command?.(state, (tr) => (next = next.applyTransaction(tr).state))).toBe(true);
  return next;
}

const marked = (state: EditorState, name: string) => {
  const type = state.schema.marks[name];
  return type !== undefined && state.doc.rangeHasMark(6, 11, type);
};

const selected = (state: EditorState) =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, 6, 11)));

describe('the shortcut table', () => {
  it('DOCE-EDITOR-6.2 remaps, adds and unbinds keys over the library table', () => {
    const table = resolveShortcuts({ bold: 'Mod-Shift-b', italic: ['Mod-i', 'Mod-e'], find: null });
    expect(table.bold).toEqual(['Mod-Shift-b']);
    expect(table.italic).toEqual(['Mod-i', 'Mod-e']);
    expect(table.find).toEqual([]);
    expect(table.underline).toEqual(DEFAULT_SHORTCUTS.underline);
    expect(resolveShortcuts()).toEqual(DEFAULT_SHORTCUTS);
  });

  it('DOCE-EDITOR-6.2 shows the first key of an action in the base library notation', () => {
    expect(formatShortcut('Mod-Shift-s')).toBe('Ctrl+Shift+S');
    expect(formatShortcut('Mod-Alt-Enter')).toBe('Ctrl+Alt+Enter');
    expect(formatShortcut('Shift-Mod--')).toBe('Ctrl+Shift+-');
    expect(formatShortcut('Mod-\\')).toBe('Ctrl+\\');
    expect(formatShortcutLabel(DEFAULT_SHORTCUTS, 'redo')).toBe('Ctrl+Y');
    expect(formatShortcutLabel(resolveShortcuts({ redo: null }), 'redo')).toBeUndefined();
  });

  it('DOCE-EDITOR-6.2 matches key presses, Mod as Ctrl or Cmd and letters by their key', () => {
    const table = DEFAULT_SHORTCUTS;
    expect(isShortcutPress(table, 'find', press({ key: 'f', ctrlKey: true }))).toBe(true);
    expect(isShortcutPress(table, 'find', press({ key: 'f', metaKey: true }))).toBe(true);
    expect(isShortcutPress(table, 'find', press({ key: 'f', ctrlKey: true, shiftKey: true }))).toBe(
      false,
    );
    expect(isShortcutPress(table, 'find', press({ key: 'f' }))).toBe(false);
    // Alt turns M into another character on a Mac; the physical key still matches.
    const comment = press({ key: 'µ', code: 'KeyM', metaKey: true, altKey: true });
    expect(isShortcutPress(table, 'comment', comment)).toBe(true);
    expect(isShortcutPress(resolveShortcuts({ comment: null }), 'comment', comment)).toBe(false);
  });

  // Key presses as browsers send them for characters typed through AltGr: Windows reports AltGr
  // (and a held Ctrl+Alt) as Ctrl and Alt with the character in `key`, flagged as AltGraph or not;
  // Linux sends the character with the AltGraph flag alone.
  const ALT_GRAPH_CHARACTERS = [
    { layout: 'German', key: 'µ', code: 'KeyM' },
    { layout: 'German', key: '@', code: 'KeyQ' },
    { layout: 'German', key: '€', code: 'KeyE' },
    { layout: 'German', key: '{', code: 'Digit7' },
    { layout: 'Polish', key: 'ś', code: 'KeyS' },
    { layout: 'Polish', key: 'ł', code: 'KeyL' },
    { layout: 'Polish', key: 'Ł', code: 'KeyL', shiftKey: true },
    { layout: 'Polish', key: 'ć', code: 'KeyC' },
    { layout: 'Polish', key: 'ż', code: 'KeyZ' },
    { layout: 'Polish', key: 'ó', code: 'KeyO' },
    { layout: 'French', key: '@', code: 'Digit0' },
    { layout: 'French', key: '~', code: 'Digit2' },
    { layout: 'French', key: '#', code: 'Digit3' },
    { layout: 'French', key: '[', code: 'Digit5' },
    { layout: 'Icelandic', key: 'þ', code: 'KeyT' },
    { layout: 'Croatian', key: 'đ', code: 'KeyF' },
    { layout: 'Polish', key: '”', code: 'KeyB' },
  ] as const;
  const altGraphPresses = ALT_GRAPH_CHARACTERS.flatMap(({ layout, key, code, ...rest }) => [
    {
      name: `${layout} AltGr ${key} on Windows`,
      init: { key, code, ctrlKey: true, altKey: true, modifierAltGraph: true, ...rest },
    },
    {
      name: `${layout} Ctrl+Alt ${key} on Windows`,
      init: { key, code, ctrlKey: true, altKey: true, ...rest },
    },
    {
      name: `${layout} AltGr ${key} on Linux`,
      init: { key, code, modifierAltGraph: true, ...rest },
    },
  ]);

  it.each(altGraphPresses)(
    'DOCE-EDITOR-6.34 runs no shortcut for a character typed through AltGr: $name',
    ({ init }) => {
      const event = press(init);
      const ids = Object.keys(DEFAULT_SHORTCUTS).filter(isShortcutId);
      expect(ids.filter((id) => isShortcutPress(DEFAULT_SHORTCUTS, id, event))).toEqual([]);
      // Nor a host's key on the same physical key.
      const letter = init.code.slice(-1).toLowerCase();
      const remapped = resolveShortcuts({
        comment: `Mod-Alt-${init.shiftKey ? 'Shift-' : ''}${letter}`,
      });
      expect(isShortcutPress(remapped, 'comment', event)).toBe(false);
    },
  );

  it("DOCE-EDITOR-6.34 still matches the Mac's Cmd+Option keys, Ctrl+Alt letters and Shift digits", () => {
    const table = DEFAULT_SHORTCUTS;
    const matches = (id: ShortcutId, init: KeyboardEventInit) =>
      isShortcutPress(table, id, press(init));
    // Option turns the letter into another character on a Mac; Firefox also flags it AltGraph.
    expect(matches('comment', { key: 'µ', code: 'KeyM', metaKey: true, altKey: true })).toBe(true);
    expect(
      matches('comment', {
        key: 'µ',
        code: 'KeyM',
        metaKey: true,
        altKey: true,
        modifierAltGraph: true,
      }),
    ).toBe(true);
    expect(matches('script', { key: 'ß', code: 'KeyS', metaKey: true, altKey: true })).toBe(true);
    expect(matches('math', { key: '¬', code: 'KeyL', metaKey: true, altKey: true })).toBe(true);
    expect(
      matches('display-math', {
        key: 'Ò',
        code: 'KeyL',
        metaKey: true,
        altKey: true,
        shiftKey: true,
      }),
    ).toBe(true);
    expect(matches('debug', { key: '∫', code: 'KeyB', metaKey: true, altKey: true })).toBe(true);
    // Where Ctrl+Alt types no character of the layout's own, the letter is the shortcut.
    expect(matches('comment', { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true })).toBe(true);
    expect(
      matches('display-math', {
        key: 'L',
        code: 'KeyL',
        ctrlKey: true,
        altKey: true,
        shiftKey: true,
      }),
    ).toBe(true);
    // Shift turns a digit into the layout's own character; the physical key still matches.
    expect(matches('heading-1', { key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true })).toBe(
      true,
    );
    expect(matches('heading-2', { key: '"', code: 'Digit2', ctrlKey: true, shiftKey: true })).toBe(
      true,
    );
  });

  it('DOCE-EDITOR-6.34 binds no document key to a character typed through AltGr', () => {
    const state = EditorState.create({
      doc: read(paragraph('Alpha')),
      plugins: createDocumentEditing(documentSchema),
    });
    const keymap = state.plugins.find((plugin) => plugin.spec.key === shortcutsKey);
    const ran: string[] = [];
    const view = new EditorView(null, {
      state,
      dispatchTransaction: (tr) => {
        ran.push(tr.doc.child(0).type.name);
      },
    });
    const keyDown = (init: KeyboardEventInit) =>
      keymap?.props.handleKeyDown?.call(keymap, view, press(init)) ?? false;
    // Polish AltGr+C types ć; Ctrl+Alt+C is the code block.
    expect(keyDown({ key: 'ć', code: 'KeyC', keyCode: 67, ctrlKey: true, altKey: true })).toBe(
      false,
    );
    expect(
      keyDown({
        key: 'ć',
        code: 'KeyC',
        keyCode: 67,
        ctrlKey: true,
        altKey: true,
        modifierAltGraph: true,
      }),
    ).toBe(false);
    expect(keyDown({ key: 'ć', code: 'KeyC', keyCode: 67, modifierAltGraph: true })).toBe(false);
    expect(ran).toEqual([]);
    expect(keyDown({ key: 'c', code: 'KeyC', keyCode: 67, ctrlKey: true, altKey: true })).toBe(
      true,
    );
  });

  it('DOCE-EDITOR-6.2 replaces with Mod-Shift-H on a Mac, where Cmd+H hides the application', () => {
    expect(getPlatformShortcuts('mac').replace).toEqual(['Mod-Shift-h']);
    expect(getPlatformShortcuts('windows').replace).toEqual(['Mod-h']);
    expect(getPlatformShortcuts('linux')).toBe(DEFAULT_SHORTCUTS);
    expect(resolveShortcuts({}, 'mac').replace).toEqual(['Mod-Shift-h']);
    expect(resolveShortcuts({ replace: 'Mod-Alt-f' }, 'mac').replace).toEqual(['Mod-Alt-f']);
    expect(formatShortcutLabel(getPlatformShortcuts('mac'), 'replace')).toBe('Ctrl+Shift+H');
    const cmdShiftH = press({ key: 'H', code: 'KeyH', metaKey: true, shiftKey: true });
    expect(isShortcutPress(getPlatformShortcuts('mac'), 'replace', cmdShiftH)).toBe(true);
    expect(isShortcutPress(getPlatformShortcuts('mac'), 'find', cmdShiftH)).toBe(false);
  });

  it('DOCE-EDITOR-6.2 lists find next and previous, and the zoom keys unbound', () => {
    const table = DEFAULT_SHORTCUTS;
    expect(isShortcutPress(table, 'find-next', press({ key: 'F3' }))).toBe(true);
    expect(isShortcutPress(table, 'find-next', press({ key: 'g', ctrlKey: true }))).toBe(true);
    expect(isShortcutPress(table, 'find-previous', press({ key: 'F3', shiftKey: true }))).toBe(
      true,
    );
    expect(
      isShortcutPress(table, 'find-previous', press({ key: 'G', metaKey: true, shiftKey: true })),
    ).toBe(true);
    expect(isShortcutPress(table, 'find-next', press({ key: 'F3', shiftKey: true }))).toBe(false);
    expect([table['zoom-in'], table['zoom-out'], table['zoom-reset']]).toEqual([[], [], []]);
    const zooming = resolveShortcuts({ 'zoom-in': ['Mod-=', 'Mod-Shift-='] });
    expect(isShortcutPress(zooming, 'zoom-in', press({ key: '=', ctrlKey: true }))).toBe(true);
  });

  it('DOCE-EDITING-2.14 lists the region keys, remappable and unbindable', () => {
    const table = DEFAULT_SHORTCUTS;
    expect(isShortcutPress(table, 'next-region', press({ key: 'F6' }))).toBe(true);
    expect(isShortcutPress(table, 'previous-region', press({ key: 'F6', shiftKey: true }))).toBe(
      true,
    );
    expect(isShortcutPress(table, 'focus-toolbar', press({ key: 'F10', altKey: true }))).toBe(true);
    expect(isShortcutPress(table, 'focus-document', press({ key: 'Escape' }))).toBe(true);
    const remapped = resolveShortcuts({ 'next-region': 'Mod-F6', 'focus-toolbar': null });
    expect(isShortcutPress(remapped, 'next-region', press({ key: 'F6' }))).toBe(false);
    expect(isShortcutPress(remapped, 'next-region', press({ key: 'F6', ctrlKey: true }))).toBe(
      true,
    );
    expect(isShortcutPress(remapped, 'focus-toolbar', press({ key: 'F10', altKey: true }))).toBe(
      false,
    );
  });

  it('DOCE-EDITOR-6.2 binds the remapped keys in the document keymap and holds the table', () => {
    const shortcuts = { bold: 'Mod-Shift-b' } as const;
    const state = EditorState.create({
      doc: read(paragraph('Alpha')),
      plugins: createDocumentEditing(documentSchema, { shortcuts }),
    });
    expect(getShortcuts(state).bold).toEqual(['Mod-Shift-b']);
    const keys = createDocumentKeys(documentSchema, undefined, getShortcuts(state));
    expect(keys['Mod-Shift-b']).toBeDefined();
    expect(keys['Mod-b']).toBeUndefined();
    const plain = EditorState.create({ doc: read(paragraph('Alpha')) });
    expect(getShortcuts(plain)).toBe(DEFAULT_SHORTCUTS);
  });

  it('DOCE-EDITOR-6.2 adds Mod-; and Mod-apostrophe for superscript and subscript', () => {
    const keys = createDocumentKeys(documentSchema);
    const doc = read(paragraph('Alpha'));
    const plugins = createDocumentEditing(documentSchema);
    const start = selected(EditorState.create({ doc, plugins }));
    expect(marked(run(start, keys['Mod-;']), 'superscript')).toBe(true);
    expect(marked(run(start, keys["Mod-'"]), 'subscript')).toBe(true);
  });

  it('DOCE-EDITOR-6.2 adds a paragraph with Enter at a gap cursor between objects', () => {
    const keys = createDocumentKeys(documentSchema);
    const doc = read(table, table);
    let state = EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
    const first = state.doc.child(0).child(0).child(1).child(0);
    const between = 5 + first.nodeSize;
    state = state.apply(state.tr.setSelection(new GapCursor(state.doc.resolve(between))));
    expect(state.selection).toBeInstanceOf(GapCursor);
    state = run(state, keys.Enter);
    const content = state.doc.child(0).child(0).child(1);
    expect(content.childCount).toBe(3);
    expect(content.child(1).type.name).toBe('paragraph');
    expect(state.selection.$from.parent.type.name).toBe('paragraph');
  });
});

// A press as a browser gives it with Caps Lock on: Shift held, the letter lower-case.
const capsLock = (name: string, mac: boolean): KeyboardEventInit => {
  const parts = name.split(/-(?!$)/);
  const key = parts.pop() ?? '';
  const has = (modifier: string) => parts.includes(modifier);
  return {
    key: key.toLowerCase(),
    code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : '',
    ctrlKey: has('Ctrl') || (has('Mod') && !mac),
    metaKey: has('Meta') || has('Cmd') || (has('Mod') && mac),
    altKey: has('Alt'),
    shiftKey: has('Shift'),
  };
};

describe('the document keymap', () => {
  it('DOCE-EDITOR-6.40 never runs the key without Shift when the one with Shift refuses', () => {
    for (const platform of ['windows', 'mac'] as const) {
      const table = getPlatformShortcuts(platform);
      const names = new Set(Object.values(table).flat());
      // Every letter key of the table that has a twin without Shift, as Mod-Shift-z has Mod-z.
      const twins = [...names].filter(
        (name) => /(^|-)Shift-[a-z]$/i.test(name) && names.has(name.replace('Shift-', '')),
      );
      expect(twins).toEqual(expect.arrayContaining(['Mod-Shift-z', 'Mod-Shift-s', 'Mod-Shift-k']));
      const ran: string[] = [];
      const bindings = Object.fromEntries(
        [...names].map((name): [string, Command] => [
          name,
          () => {
            ran.push(name);
            return !name.includes('Shift-');
          },
        ]),
      );
      const keymap = createShortcuts(table, bindings, platform);
      const view = new EditorView(null, { state: EditorState.create({ doc: read() }) });
      for (const name of twins) {
        ran.length = 0;
        const handled = keymap.props.handleKeyDown?.call(
          keymap,
          view,
          press(capsLock(name, platform === 'mac')),
        );
        expect({ name, platform, handled, ran }).toEqual({
          name,
          platform,
          handled: false,
          ran: [name],
        });
      }
      view.destroy();
    }
  });

  it('DOCE-EDITOR-6.40 redoes with Ctrl+Shift+Z under Caps Lock and never undoes', () => {
    let state = EditorState.create({
      doc: read(paragraph('Alpha')),
      plugins: createDocumentEditing(documentSchema, { shortcuts: {} }),
    });
    const view = new EditorView(null, {
      state,
      dispatchTransaction: (tr) => {
        state = state.apply(tr);
        view.updateState(state);
      },
    });
    view.dispatch(view.state.tr.insertText(' Beta', TextSelection.atEnd(view.state.doc).from));
    const keymap = view.state.plugins.find((plugin) => plugin.spec.key === shortcutsKey);
    const keyDown = (init: KeyboardEventInit) =>
      keymap?.props.handleKeyDown?.call(keymap, view, press(init));
    const text = () => view.state.doc.textContent;
    expect(keyDown({ key: 'z', code: 'KeyZ', ctrlKey: true })).toBe(true);
    expect(text()).toBe('Alpha');
    const redo = { key: 'z', code: 'KeyZ', ctrlKey: true, shiftKey: true };
    expect(keyDown(redo)).toBe(true);
    expect(text()).toBe('Alpha Beta');
    // Nothing left to redo: the press does nothing, where it used to undo again.
    expect(keyDown(redo)).toBe(false);
    expect(text()).toBe('Alpha Beta');
    view.destroy();
  });

  it('DOCE-EDITOR-6.40 matches a plain letter by itself, not by the key it sits on', () => {
    // Ctrl+Y on a German layout, where Y is on the Z key, is redo and never undo.
    expect(
      isShortcutPress(DEFAULT_SHORTCUTS, 'undo', press({ key: 'y', code: 'KeyZ', ctrlKey: true })),
    ).toBe(false);
    expect(
      isShortcutPress(DEFAULT_SHORTCUTS, 'redo', press({ key: 'y', code: 'KeyZ', ctrlKey: true })),
    ).toBe(true);
    // A layout without Latin letters matches by the physical key.
    expect(
      isShortcutPress(DEFAULT_SHORTCUTS, 'undo', press({ key: 'я', code: 'KeyZ', ctrlKey: true })),
    ).toBe(true);
  });

  it('DOCE-EDITOR-6.40 binds Mod as Cmd on a Mac, leaving Ctrl keys to the platform', () => {
    const ran: string[] = [];
    const keymap = createShortcuts(
      DEFAULT_SHORTCUTS,
      { 'Mod-a': () => (ran.push('Mod-a'), true) },
      'mac',
    );
    const view = new EditorView(null, { state: EditorState.create({ doc: read() }) });
    const keyDown = (init: KeyboardEventInit) =>
      keymap.props.handleKeyDown?.call(keymap, view, press(init));
    expect(keyDown({ key: 'a', code: 'KeyA', ctrlKey: true })).toBe(false);
    expect(keyDown({ key: 'a', code: 'KeyA', metaKey: true })).toBe(true);
    expect(ran).toEqual(['Mod-a']);
    view.destroy();
  });
});

// A view over two paragraphs with the document's editing, the caret in the first's middle, or
// at the second's start.
function viewAt(where: 'middle' | 'second') {
  const doc = read(paragraph('One two'), paragraph('Three'));
  const state = EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
  const view = new EditorView(document.createElement('div'), { state });
  const starts: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) starts.push(pos + 1);
    return !node.isTextblock;
  });
  const [first = 0, next = 0] = starts;
  const at = where === 'middle' ? first + 4 : next;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
  return view;
}

const texts = (view: EditorView) => {
  const found: string[] = [];
  view.state.doc.descendants((node) => {
    if (node.isTextblock) found.push(node.textContent);
    return !node.isTextblock;
  });
  return found;
};

describe('the keys ProseMirror makes up', () => {
  it('DOCE-EDITOR-6.41 matches no shortcut with a made-up Enter or Backspace', () => {
    for (const event of [madeUpEnter(), madeUpBackspace()]) {
      const pressed = Object.keys(DEFAULT_SHORTCUTS)
        .filter(isShortcutId)
        .filter((id) => isShortcutPress(DEFAULT_SHORTCUTS, id, event));
      expect(pressed).toEqual([]);
    }
  });

  it('DOCE-EDITOR-6.41 runs every key handler of the editing on them without throwing', () => {
    const view = viewAt('middle');
    const asked: string[] = [];
    for (const event of [madeUpEnter(), madeUpBackspace()]) {
      for (const plugin of view.state.plugins) {
        const { handleKeyDown, handleDOMEvents } = plugin.props;
        if (handleKeyDown) {
          handleKeyDown.call(plugin, view, event);
          asked.push(event.key);
        }
        handleDOMEvents?.keydown?.call(plugin, view, event);
      }
    }
    expect(asked.filter((key) => key === 'Enter').length).toBeGreaterThan(1);
    view.destroy();
  });

  it('DOCE-EDITOR-6.41 splits the block on a made-up Enter and joins it on a made-up Backspace', () => {
    const split = viewAt('middle');
    expect(split.someProp('handleKeyDown', (handle) => handle(split, madeUpEnter()))).toBe(true);
    expect(texts(split)).toEqual(['One ', 'two', 'Three']);
    split.destroy();
    const join = viewAt('second');
    expect(join.someProp('handleKeyDown', (handle) => handle(join, madeUpBackspace()))).toBe(true);
    expect(texts(join)).toEqual(['One twoThree']);
    join.destroy();
  });
});
