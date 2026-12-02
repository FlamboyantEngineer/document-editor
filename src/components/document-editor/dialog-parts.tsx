// What the editor's object dialogs share: the dialog itself, open until it closes and handing focus
// back to the document, and its primary action, which runs a command on the view.

import {
  Dialog,
  type DialogAction,
  type DialogProps as LibraryDialogProps,
} from '@flamboyantengineer/ui-components/dialog';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, type EditorState, NodeSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useCallback, useRef } from 'react';
import type { DocumentEditorLabels } from './editor-labels.js';
import { runCommand } from './table-actions.js';

/** What each dialog is given. */
export interface DialogProps {
  readonly view: EditorView;
  readonly labels: DocumentEditorLabels;
  readonly onClose: () => void;
}

/** What a host's own dialog is given: the view, the editor's labels, its data and closing. */
export interface HostDialogProps extends DialogProps {
  /** What the opener handed the dialog (`openDialog({ kind: 'host', name, data })`). */
  readonly data?: unknown;
}

/** The node selected, when it is of one of the types. */
export function selectedNode(state: EditorState, types: readonly string[]): ProseMirrorNode | null {
  const { selection } = state;
  return selection instanceof NodeSelection && types.includes(selection.node.type.name)
    ? selection.node
    : null;
}

/** A menu label without its trailing ellipsis, as a dialog's title. */
export const titleOf = (label: string) => label.replace(/…$/, '');

/** The primary action that runs a command on the view, then closes the dialog. */
export const applying = (
  view: EditorView,
  { label, command, isDisabled = false }: { label: string; command: Command; isDisabled?: boolean },
): DialogAction => ({
  label,
  isDisabled: isDisabled || !command(view.state, undefined, view),
  onPress: (close) => {
    close();
    runCommand(view, command);
  },
});

// Whether the writer has changed a field of the dialog: any input or change event inside it, from
// a text field, a check box, a code or math editor alike.
function useEdited() {
  const edited = useRef(false);
  const watch = useCallback((element: HTMLDivElement | null) => {
    if (!element) return undefined;
    const mark = () => {
      edited.current = true;
    };
    element.addEventListener('input', mark);
    element.addEventListener('change', mark);
    return () => {
      element.removeEventListener('input', mark);
      element.removeEventListener('change', mark);
    };
  }, []);
  return { watch, isEdited: () => edited.current };
}

/**
 * A dialog of the editor's, open until it closes, handing focus back to the document. A press
 * outside closes it only until the writer changes one of its fields; after that only Cancel, Escape
 * or its close button do, so a stray click does not throw their input away (DOCE-EDITOR-4.16). A
 * host's own dialog renders it too, so it looks and behaves as the editor's.
 */
export function EditorModal({
  view,
  onClose,
  children,
  ...rest
}: Omit<
  LibraryDialogProps,
  'isOpen' | 'onOpenChange' | 'children' | 'ref' | 'shouldCloseOnInteractOutside'
> & {
  view: EditorView;
  onClose: () => void;
  children: LibraryDialogProps['children'];
}) {
  const { watch, isEdited } = useEdited();
  return (
    <Dialog
      {...rest}
      ref={watch}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      shouldCloseOnInteractOutside={() => !isEdited()}
      finalFocus={() => view.dom}
    >
      {children}
    </Dialog>
  );
}
