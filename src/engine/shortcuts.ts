// The editor's shortcuts as one table: the keys of each action by its id, in ProseMirror's key
// notation (`Mod-b`, `Mod-Shift-z`; Mod is Ctrl, or Cmd on a Mac). The document's keymap binds
// them, the editor's own keys read them, the toolbar and menus show them, and a host remaps any of
// them through the editing's `shortcuts` option.

import {
  getShortcutPlatform,
  type ShortcutPlatform,
} from '@flamboyantengineer/ui-components/shortcut';
import { type Command, type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { isString } from '../utils/value-guards.js';

/** The library's shortcuts by id, each its keys, the first the one the toolbar and menus show. */
export const DEFAULT_SHORTCUTS = {
  undo: ['Mod-z'],
  redo: ['Mod-y', 'Mod-Shift-z'],
  'select-all': ['Mod-a'],
  bold: ['Mod-b'],
  italic: ['Mod-i'],
  underline: ['Mod-u'],
  strikethrough: ['Mod-Shift-s'],
  code: ['Mod-Alt-i'],
  superscript: ['Mod-.', 'Mod-;'],
  subscript: ['Mod-,', "Mod-'"],
  'clear-formatting': ['Mod-\\', 'Mod-Space'],
  paragraph: ['Mod-Shift-0'],
  'heading-1': ['Mod-Shift-1'],
  'heading-2': ['Mod-Shift-2'],
  'heading-3': ['Mod-Shift-3'],
  'heading-4': ['Mod-Shift-4'],
  'heading-5': ['Mod-Shift-5'],
  'heading-6': ['Mod-Shift-6'],
  'bullet-list': ['Mod-Shift-8'],
  'numbered-list': ['Mod-Shift-7'],
  checklist: ['Mod-Shift-9'],
  'check-item': ['Mod-Enter'],
  'page-break': ['Mod-Alt-Enter'],
  'code-block': ['Mod-Alt-c'],
  footnote: ['Mod-Alt-f'],
  figure: [],
  'insert-table': ['Mod-Alt-t'],
  math: ['Mod-Alt-l'],
  'display-math': ['Mod-Alt-Shift-l'],
  script: ['Mod-Alt-s'],
  reference: ['Mod-k'],
  comment: ['Mod-Alt-m'],
  'copy-link': ['Mod-Shift-k'],
  'paste-plain': ['Mod-Shift-v'],
  find: ['Mod-f'],
  replace: ['Mod-h'],
  'find-next': ['F3', 'Mod-g'],
  'find-previous': ['Shift-F3', 'Mod-Shift-g'],
  'zoom-in': [],
  'zoom-out': [],
  'zoom-reset': [],
  'next-region': ['F6'],
  'previous-region': ['Shift-F6'],
  'focus-toolbar': ['Alt-F10'],
  'focus-document': ['Escape'],
  save: ['Mod-s'],
  print: ['Mod-p'],
  debug: ['Mod-Alt-b', 'Mod-Alt-Shift-b'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

/**
 * The keys that differ on a Mac, over `DEFAULT_SHORTCUTS`: Cmd+H hides the application there
 * before the page sees it, so replacing is Cmd+Shift+H.
 */
const MAC_SHORTCUTS = {
  replace: ['Mod-Shift-h'],
} as const satisfies Readonly<Partial<Record<keyof typeof DEFAULT_SHORTCUTS, readonly string[]>>>;

/** An action the shortcut table binds. */
export type ShortcutId = keyof typeof DEFAULT_SHORTCUTS;

/** The keys of every action, by its id. */
export type ShortcutTable = Readonly<Record<ShortcutId, readonly string[]>>;

/** Whether a name is one of the table's actions. */
export const isShortcutId = (name: string): name is ShortcutId =>
  Object.hasOwn(DEFAULT_SHORTCUTS, name);

/** A host's remapping: an action's keys in place of the library's, none to leave it unbound. */
export type ShortcutOverrides = Readonly<
  Partial<Record<ShortcutId, string | readonly string[] | null>>
>;

/** Holds the editor's shortcut table, which the chrome and the editor's own keys read. */
export const shortcutsKey = new PluginKey<ShortcutTable>('document-shortcuts');

// A key name split into its modifiers and its key: `Mod-Shift--` is Mod, Shift and `-`.
const partsOf = (name: string) => {
  const parts = name.split(/-(?!$)/);
  const key = parts.pop() ?? '';
  return { key, modifiers: new Set(parts) };
};

// How the base library's shortcut notation names a modifier: Ctrl is Cmd on a Mac.
const SHOWN_MODIFIERS = new Map<string, string>([
  ['Mod', 'Ctrl'],
  ['Ctrl', 'Ctrl'],
  ['Control', 'Ctrl'],
  ['Cmd', 'Meta'],
  ['Meta', 'Meta'],
  ['Alt', 'Alt'],
  ['Shift', 'Shift'],
]);

// The order the notation lists modifiers in.
const MODIFIER_ORDER = ['Ctrl', 'Meta', 'Alt', 'Shift'];

const MAC_TABLE: ShortcutTable = { ...DEFAULT_SHORTCUTS, ...MAC_SHORTCUTS };

/** The library's table on a platform, by default the browser's: on a Mac with `MAC_SHORTCUTS`. */
export function getPlatformShortcuts(
  platform: ShortcutPlatform = getShortcutPlatform(),
): ShortcutTable {
  return platform === 'mac' ? MAC_TABLE : DEFAULT_SHORTCUTS;
}

/** The library's table on the platform with a host's remapping applied. */
export function resolveShortcuts(
  overrides: ShortcutOverrides = {},
  platform: ShortcutPlatform = getShortcutPlatform(),
): ShortcutTable {
  const table: Record<ShortcutId, readonly string[]> = { ...getPlatformShortcuts(platform) };
  for (const [id, keys] of Object.entries(overrides)) {
    if (keys === undefined || !isShortcutId(id)) continue;
    table[id] = keys === null ? [] : isString(keys) ? [keys] : keys;
  }
  return table;
}

/**
 * The document's keymap: binds its keys and holds the table they came from, for the chrome and the
 * editor's own keys to read. Each key press runs the bindings whose keys it presses exactly, Mod
 * being Cmd on a Mac and Ctrl elsewhere: a press with Shift never runs a binding without it, even
 * where the one with Shift refuses, as with Caps Lock on, when the letter arrives lower-case with
 * Shift (DOCE-EDITOR-6.40).
 */
export function createShortcuts(
  table: ShortcutTable,
  bindings: Readonly<Record<string, Command>>,
  platform: ShortcutPlatform = getShortcutPlatform(),
): Plugin<ShortcutTable> {
  const mod = platform === 'mac' ? 'meta' : 'ctrl';
  const bound = Object.entries(bindings).map(([name, command]) => ({
    keys: keyOf(name, mod),
    command,
  }));
  return new Plugin({
    key: shortcutsKey,
    state: { init: () => table, apply: (_tr, value) => value },
    props: {
      handleKeyDown(view, event) {
        const held = modifiersOf(event);
        return (
          !typesAltGraph(event, held) &&
          bound.some(
            ({ keys, command }) =>
              pressesKey(event, keys, held) && command(view.state, view.dispatch, view),
          )
        );
      },
    },
  });
}

/** The table a state's editing installed, or the library's own on the platform. */
export function getShortcuts(state: EditorState): ShortcutTable {
  return shortcutsKey.getState(state) ?? getPlatformShortcuts();
}

/**
 * A key name in the base library's shortcut notation, such as `Ctrl+Shift+S` for `Mod-Shift-s`,
 * which shows Cmd on a Mac.
 */
export function formatShortcut(name: string): string {
  const { key, modifiers } = partsOf(name);
  const shown = MODIFIER_ORDER.filter((modifier) =>
    [...modifiers].some((each) => SHOWN_MODIFIERS.get(each) === modifier),
  );
  return [...shown, key.length === 1 ? key.toUpperCase() : key].join('+');
}

/** The first key of an action, as the toolbar and menus show it; none while it is unbound. */
export function formatShortcutLabel(table: ShortcutTable, id: ShortcutId): string | undefined {
  const [first] = table[id];
  return first === undefined ? undefined : formatShortcut(first);
}

// The physical key a key name means, for keys a modifier turns into another character: Shift on a
// digit, or a held Alt (Option) on a Mac.
function codeOf(key: string): string | null {
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return null;
}

// Whether an event is the browser's key event, which holds modifiers. ProseMirror asks the key
// handlers about an Enter or Backspace it reads from a change of the page's text, as a phone's
// keyboard makes, with an event of its own making: an `Event` with a key, a code and a key code
// only (`keyEvent` in prosemirror-view), which is a plain key, no modifier held (DOCE-EDITOR-6.41).
const holdsModifiers = (event: Event): event is KeyboardEvent => 'getModifierState' in event;

const NO_MODIFIERS = { ctrl: false, meta: false, alt: false, shift: false, altGraph: false };

// The modifiers a key event holds.
function modifiersOf(event: KeyboardEvent): typeof NO_MODIFIERS {
  if (!holdsModifiers(event)) return NO_MODIFIERS;
  return {
    ctrl: event.ctrlKey,
    meta: event.metaKey,
    alt: event.altKey,
    shift: event.shiftKey,
    altGraph: event.getModifierState('AltGraph'),
  };
}

// Whether a key event types a character through AltGr (µ, ś, ł, @): the writer means the character,
// never a shortcut. Browsers flag AltGr as a modifier of its own, and Windows also reports it, as
// it treats a held Ctrl+Alt, as Ctrl and Alt with the character in `key`. A held Cmd is never
// AltGr, so the Mac's Cmd+Option keys stay shortcuts in every browser.
function typesAltGraph(event: KeyboardEvent, held: typeof NO_MODIFIERS): boolean {
  if (held.meta) return false;
  if (held.altGraph) return true;
  if (!held.ctrl || !held.alt || Array.from(event.key).length !== 1) return false;
  // Shift turns a digit into a character of the layout's own (Ctrl+Alt+Shift+1 types `!`).
  if (held.shift && event.code.startsWith('Digit')) return false;
  const base = /^(?:Key|Digit)(.)$/.exec(event.code)?.[1];
  return base !== undefined && event.key.toLowerCase() !== base.toLowerCase();
}

// A key name read for matching: its key and the modifiers it holds, Mod as Ctrl, Cmd or either.
interface KeyOf {
  readonly key: string;
  readonly code: string | null;
  readonly ctrl: boolean | 'either';
  readonly meta: boolean | 'either';
  readonly alt: boolean;
  readonly shift: boolean;
}

function keyOf(name: string, mod: 'ctrl' | 'meta' | 'either'): KeyOf {
  const { key, modifiers } = partsOf(name);
  const has = (...names: string[]) => names.some((each) => modifiers.has(each));
  const ctrl = has('Ctrl', 'Control');
  const meta = has('Cmd', 'Meta');
  const withMod = has('Mod');
  return {
    key: key.toLowerCase(),
    code: codeOf(key),
    ctrl: withMod && mod === 'either' ? 'either' : ctrl || (withMod && mod === 'ctrl'),
    meta: withMod && mod === 'either' ? 'either' : meta || (withMod && mod === 'meta'),
    alt: has('Alt'),
    shift: has('Shift'),
  };
}

// A plain letter or digit, which names its key whatever key the layout puts it on.
const PLAIN_CHARACTER = /^[a-z0-9]$/i;

// Whether a key event presses a key: its modifiers exactly, and the key by the character it typed,
// or by its physical key where a modifier or the layout made that character another one than a
// plain letter or digit (Shift on a digit, a held Alt on a Mac, a Cyrillic layout); a plain letter
// always names itself, so Ctrl+Y on a German layout, where Y sits on the Z key, is never Ctrl+Z.
function pressesKey(event: KeyboardEvent, keys: KeyOf, held: typeof NO_MODIFIERS): boolean {
  if (keys.ctrl === 'either' ? !(held.ctrl || held.meta) : held.ctrl !== keys.ctrl) return false;
  if (keys.meta !== 'either' && held.meta !== keys.meta) return false;
  if (held.alt !== keys.alt || held.shift !== keys.shift) return false;
  const pressed = event.key === ' ' ? 'Space' : event.key;
  if (pressed.toLowerCase() === keys.key) return true;
  return !PLAIN_CHARACTER.test(pressed) && keys.code !== null && event.code === keys.code;
}

/** Whether a key event presses one of an action's keys. */
export function isShortcutPress(table: ShortcutTable, id: ShortcutId, event: KeyboardEvent) {
  if (!table[id].length) return false;
  const held = modifiersOf(event);
  return (
    !typesAltGraph(event, held) &&
    table[id].some((name) => pressesKey(event, keyOf(name, 'either'), held))
  );
}
