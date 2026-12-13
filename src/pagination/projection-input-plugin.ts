// The paged projection's own input plugin: keys and paste run on the canonical state, and a press
// on the pages may start a cell selection across the parts of a split table.

import type { Slice } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import { movePastFootnotes } from '../engine/body-arrows.js';
import { canonicalKeys, canonicalPaste, type CanonicalPluginsSource } from './canonical-plugins.js';
import { pressBelowContent } from './page-caret.js';
import { canonicalCellAt, projectionKeys } from './projection-input.js';
import { moveAcrossBreak, runCommand, send, type Session, take } from './projection-session.js';

// The projection's own plugin: keys and paste run on the canonical state, and a press may start a
// cell selection across the parts of a split table.
export function inputPlugin(session: () => Session, source: CanonicalPluginsSource): Plugin {
  let keys: ReturnType<typeof projectionKeys> | null = null;
  const delegated = canonicalKeys(source);
  const pasted = canonicalPaste(source);
  return new Plugin({
    props: {
      handleKeyDown(view, event) {
        if (view.composing || event.isComposing) return false;
        keys ??= projectionKeys({
          keys: session().options.keys,
          run: (command) => runCommand(session(), command),
          across: (move) => moveAcrossBreak(session(), move),
          delegate: (pressed) => delegated(view, pressed),
        });
        // A physical page can end in notes in the middle of one canonical body.
        const handled = keys(view, event) || movePastFootnotes(view, event);
        const arrow = !event.shiftKey && event.key.startsWith('Arrow');
        if (!handled && arrow) session().cells.release();
        return handled;
      },
      handlePaste: (view, event, slice: Slice) =>
        pasted(view, event, slice) ||
        slice.size === 0 ||
        runCommand(session(), (state, dispatch) => {
          dispatch?.(
            state.tr
              .replaceSelection(slice)
              .setMeta('paste', true)
              .setMeta('uiEvent', 'paste')
              .scrollIntoView(),
          );
          return true;
        }),
      handleDOMEvents: {
        mousedown(view, event) {
          const current = session();
          if (pressBelowContent(view, event, source)) return true;
          current.cells.release();
          current.cells.drag(view, event, {
            cellAt: (moved) => canonicalCellAt(view, current, moved),
            canonical: () => current.canonical,
            select(tr) {
              send(current, tr);
              take(current, current.projection.tr);
            },
          });
          return false;
        },
      },
    },
  });
}

// Some keyboards send a cancelable edit with no keydown. A native deletion at a page
// boundary would try to join the two wrappers. Offer the same commands as a physical key
// after the body selection, host and canonical plugins have had their own beforeinput.
function editingKey(type: string): KeyboardEventInit | null {
  switch (type) {
    case 'deleteContentBackward':
      return { key: 'Backspace' };
    case 'deleteContentForward':
      return { key: 'Delete' };
    case 'insertParagraph':
      return { key: 'Enter' };
    case 'insertLineBreak':
      return { key: 'Enter', shiftKey: true };
    default:
      return null;
  }
}

export function inputWithoutKeyDown(): Plugin {
  // Never replay a real key. In particular ProseMirror on iOS defers handling Enter
  // until it sees the native change, with a timer if that change never arrives.
  let pressed: string | null = null;
  const release = () => {
    pressed = null;
    return false;
  };
  return new Plugin({
    props: {
      handleDOMEvents: {
        keydown(_view, event) {
          pressed = event.key;
          return false;
        },
        keyup: release,
        blur: release,
        beforeinput(view, event) {
          if (
            event.defaultPrevented ||
            !event.cancelable ||
            !view.editable ||
            view.composing ||
            event.isComposing ||
            event.target !== view.dom
          )
            return false;
          const key = editingKey(event.inputType);
          const owner = view.dom.ownerDocument.defaultView;
          if (!key || key.key === pressed || !owner) return false;
          const press = new owner.KeyboardEvent('keydown', key);
          if (!view.someProp('handleKeyDown', (handle) => handle(view, press))) return false;
          event.preventDefault();
          return true;
        },
      },
    },
  });
}
