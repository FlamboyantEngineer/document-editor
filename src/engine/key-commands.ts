// The keys a keymap binds, each to its command, as ProseMirror's keymap takes them.

import type { Command } from 'prosemirror-state';

/** Commands by the key that runs them, written as ProseMirror names keys (`Mod-b`, `Shift-Enter`). */
export type KeyCommands = Record<string, Command>;
